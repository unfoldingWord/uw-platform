import type { AssistLink, ChannelSentenceKey } from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Database } from '@uw/db/client';
import {
  EngineNotAvailableError,
  untrusted,
  type ChannelNotice,
  type ModelEngine,
} from '@uw/harness';
import { personActing } from '../../measures/authority.ts';
import { topicOfPage } from '../chat/topics.ts';
import { applyActions, applyLinks, type LinksApplied, type PlannedTask } from './apply.ts';
import { assistCandidates, candidateList, frequentTerms } from './candidates.ts';
import { activeCorrelator, type Correlator } from './persona.ts';
import { actionsPrompt, linkPrompt } from './prompt.ts';
import { actionItems, keptLinks, numberedTranscript, replyOf } from './replies.ts';
import { assistSources, type AssistSources } from './sources.ts';

export type AssistDeps = {
  readonly db: Database;
  readonly engine: ModelEngine;
  readonly announce: ((notice: ChannelNotice) => Promise<unknown>) | null;
  readonly now: () => Date;
  readonly newId: () => string;
  readonly traceId: string;
};

export type AssistStart = {
  readonly meetingPageId: string;
  readonly requesterId: string;
  readonly want: 'links' | 'tasks' | 'both';
  readonly requestId: string;
};

export type AssistStep = <T>(name: string, work: () => Promise<T>) => Promise<T>;

type Reply = { readonly text: string | null; readonly model: string } | 'not_configured';

const NONE: LinksApplied = { applied: 0, pending: 0 };

type Acting = { readonly actor: Principal; readonly sources: AssistSources };

async function requester(deps: AssistDeps, start: AssistStart): Promise<Acting | null> {
  const at = deps.now();
  const actor = await personActing(deps.db, start.requesterId, at);
  if (actor === null) return null;
  const sources = await assistSources(deps.db, actor, start.meetingPageId, at);
  if (sources === null) return null;
  const area = { kind: 'area', area: sources.meeting.jdArea } as const;
  return can(actor, 'write', area, at) ? { actor, sources } : null;
}

async function asRequester<T>(
  deps: AssistDeps,
  start: AssistStart,
  work: (actor: Principal, sources: AssistSources) => Promise<T>,
): Promise<T | null> {
  const acting = await requester(deps, start);
  return acting === null ? null : work(acting.actor, acting.sources);
}

async function turnOf(deps: AssistDeps, persona: Correlator, prompt: string): Promise<Reply> {
  try {
    const result = await deps.engine.turn({
      engine: persona.engine,
      model: persona.model,
      pinnedProvider: persona.provider,
      persona: persona.identity,
      instructions: persona.instructions,
      tools: [],
      messages: [{ role: 'user', text: prompt }],
      traceId: deps.traceId,
    });
    return { text: result.text, model: result.resolvedModel };
  } catch (error) {
    if (error instanceof EngineNotAvailableError) return 'not_configured';
    throw error;
  }
}

function transcriptOf(sources: AssistSources) {
  const lines = sources.transcript?.lines ?? [];
  return untrusted({ source: 'transcript', itemId: null, text: numberedTranscript(lines) });
}

function calendarOf(sources: AssistSources) {
  const summary = sources.calendarSummary;
  return summary === null
    ? null
    : untrusted({ source: 'calendar_text', itemId: null, text: summary });
}

type Found = { readonly links: readonly AssistLink[]; readonly model: string } | 'not_configured';

async function findLinks(
  deps: AssistDeps,
  persona: Correlator,
  sources: AssistSources,
  actor: Principal,
) {
  const lines = sources.transcript?.lines ?? [];
  const terms = frequentTerms(lines, sources.calendarSummary);
  const candidates = await assistCandidates(deps.db, actor, terms, deps.now());
  if (candidates.length === 0) return { links: [], model: persona.model };
  const listed = untrusted({
    source: 'page_from_agent',
    itemId: null,
    text: candidateList(candidates),
  });
  const prompt = linkPrompt({
    transcript: transcriptOf(sources),
    calendar: calendarOf(sources),
    candidates: listed,
  });
  const reply = await turnOf(deps, persona, prompt);
  if (reply === 'not_configured') return reply;
  const ids = new Set(candidates.map((page) => page.pageId));
  return { links: keptLinks(replyOf(reply.text)?.links ?? [], ids), model: reply.model };
}

type Planned = { readonly tasks: readonly PlannedTask[] } | 'not_configured';

async function extractActions(
  deps: AssistDeps,
  persona: Correlator,
  sources: AssistSources,
): Promise<Planned> {
  const lines = sources.transcript?.lines ?? [];
  if (lines.length === 0) return { tasks: [] };
  const attendees = sources.attendees.map((person) => person.name);
  const reply = await turnOf(
    deps,
    persona,
    actionsPrompt({ transcript: transcriptOf(sources), attendees }),
  );
  if (reply === 'not_configured') return reply;
  const items = actionItems(replyOf(reply.text)?.actions ?? [], lines, sources.attendees);
  return { tasks: items.map((item) => ({ ...item, taskId: deps.newId() })) };
}

function writeOf(deps: AssistDeps, start: AssistStart, persona: Correlator, model: string) {
  return {
    requestId: start.requestId,
    traceId: deps.traceId,
    at: deps.now(),
    engine: persona.engine,
    model,
    newId: deps.newId,
  };
}

async function linkSteps(
  deps: AssistDeps,
  start: AssistStart,
  persona: Correlator,
  step: AssistStep,
) {
  const found = await step('find_links', () =>
    asRequester<Found>(deps, start, (actor, sources) => findLinks(deps, persona, sources, actor)),
  );
  if (found === null || found === 'not_configured') return found;
  const links = found.links;
  return step('apply_links', () =>
    asRequester(deps, start, (actor, sources) =>
      applyLinks(
        deps.db,
        actor,
        sources.meeting,
        links,
        writeOf(deps, start, persona, found.model),
      ),
    ),
  );
}

async function taskSteps(
  deps: AssistDeps,
  start: AssistStart,
  persona: Correlator,
  step: AssistStep,
) {
  const planned = await step('extract_actions', () =>
    asRequester<Planned>(deps, start, (_actor, sources) => extractActions(deps, persona, sources)),
  );
  if (planned === null || planned === 'not_configured') return planned;
  return step('apply_actions', () =>
    asRequester(deps, start, async (actor, sources) => {
      if (sources.transcript === null) return 0;
      const place = { meeting: sources.meeting, transcriptPageId: sources.transcript.pageId };
      const write = { requestId: start.requestId, traceId: deps.traceId, at: deps.now() };
      return applyActions(deps.db, actor, place, planned.tasks, write);
    }),
  );
}

async function announced(deps: AssistDeps, pageId: string, sentence: ChannelSentenceKey) {
  const topic = await topicOfPage(deps.db, pageId);
  if (topic === null || deps.announce === null) return 0;
  const notice = { jdArea: topic.jdArea, topic: topic.topic, sentence, path: `/pages/${pageId}` };
  await deps.announce({ ...notice, traceId: deps.traceId });
  return 1;
}

async function announceAll(
  deps: AssistDeps,
  start: AssistStart,
  links: LinksApplied,
  tasks: number,
) {
  let sent = 0;
  if (links.pending > 0) sent += await announced(deps, start.meetingPageId, 'links_to_review');
  if (tasks > 0) sent += await announced(deps, start.meetingPageId, 'tasks_waiting');
  return sent;
}

export async function runMeetingAssist(
  deps: AssistDeps,
  start: AssistStart,
  step: AssistStep,
): Promise<string> {
  const permitted = await step('authority', async () => (await requester(deps, start)) !== null);
  if (!permitted) return 'not_permitted';
  const persona = await step('persona', () => activeCorrelator(deps.db));
  if (persona === null) return 'assist_not_configured';
  const links = start.want === 'tasks' ? NONE : await linkSteps(deps, start, persona, step);
  if (links === 'not_configured') return 'assist_not_configured';
  const tasks = start.want === 'links' ? 0 : await taskSteps(deps, start, persona, step);
  if (tasks === 'not_configured') return 'assist_not_configured';
  if (links === null || tasks === null) return 'not_permitted';
  await step('announce', () =>
    asRequester(deps, start, () => announceAll(deps, start, links, tasks)),
  );
  return 'finished';
}
