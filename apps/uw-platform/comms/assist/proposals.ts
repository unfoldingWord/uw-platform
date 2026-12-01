import { ORIGIN_EXCERPT_LIMIT, type ErrorReason } from '@uw/contracts';
import type { Principal } from '@uw/core/principal';
import type { Database } from '@uw/db/client';
import { readPage } from '../../pages/store.ts';
import { suggestTask } from '../../tasks/suggest.ts';
import { meetingByPage } from '../meetings/store.ts';
import { proposeLink, recordMeetingOrigin } from './links.ts';
import { lineText, transcriptLines } from './replies.ts';
import { transcriptPageOf } from './sources.ts';

export type ProposalWrite = {
  readonly traceId: string;
  readonly at: Date;
  readonly newId: () => string;
};

type Refused = { readonly ok: false; readonly reason: ErrorReason; readonly detail?: object };

export type LinkProposed =
  { readonly ok: true; readonly suggestionId: string; readonly state: 'pending' } | Refused;

export type TaskProposed = { readonly ok: true; readonly taskId: string } | Refused;

const AGENT_CONFIDENCE_BP = 0;

async function readableMeeting(db: Database, actor: Principal, pageId: string, at: Date) {
  const page = await readPage(db, actor, pageId, at);
  const meeting = page === null ? null : await meetingByPage(db, pageId);
  return page === null || meeting === null ? null : { pageId, jdArea: meeting.jdArea };
}

export async function proposeMeetingLink(
  db: Database,
  actor: Principal,
  input: { readonly meetingPageId: string; readonly entityPageId: string; readonly why: string },
  write: ProposalWrite,
): Promise<LinkProposed> {
  const meeting = await readableMeeting(db, actor, input.meetingPageId, write.at);
  if (meeting === null) return { ok: false, reason: 'meeting_not_found' };
  if ((await readPage(db, actor, input.entityPageId, write.at)) === null) {
    return { ok: false, reason: 'page_not_found', detail: { pageId: input.entityPageId } };
  }
  const made = await proposeLink(db, {
    id: write.newId(),
    meetingPageId: meeting.pageId,
    entityPageId: input.entityPageId,
    confidenceBp: AGENT_CONFIDENCE_BP,
    why: input.why.trim(),
    proposedBy: actor.identity,
    engine: null,
    model: null,
    state: 'pending',
    requestId: write.newId(),
    traceId: write.traceId,
  });
  return { ok: true, suggestionId: made.suggestionId, state: 'pending' };
}

type Anchored = { readonly transcriptPageId: string; readonly excerpt: string };

async function anchorOf(
  db: Database,
  actor: Principal,
  place: { readonly meetingPageId: string; readonly line: number | null },
  at: Date,
): Promise<Anchored | null | 'missing'> {
  if (place.line === null) return null;
  const transcriptPageId = await transcriptPageOf(db, place.meetingPageId);
  const page = transcriptPageId === null ? null : await readPage(db, actor, transcriptPageId, at);
  const line = page === null ? undefined : transcriptLines(page.bodyMd).at(place.line - 1);
  if (page === null || line === undefined) return 'missing';
  return { transcriptPageId: page.id, excerpt: lineText(line).slice(0, ORIGIN_EXCERPT_LIMIT) };
}

export type AgentTask = {
  readonly meetingPageId: string;
  readonly title: string;
  readonly ownerPersonId: string | null;
  readonly line: number | null;
  readonly due: string | null;
};

function taskOf(input: AgentTask, place: { readonly pageId: string; readonly jdArea: string }) {
  return (taskId: string, anchor: Anchored | null) => ({
    taskId,
    jdArea: place.jdArea,
    title: input.title,
    pageId: place.pageId,
    due: input.due,
    assignees: input.ownerPersonId === null ? [] : [input.ownerPersonId],
    source: 'agent',
    description: anchor?.excerpt ?? '',
  });
}

function originOf(input: AgentTask, anchor: Anchored | null) {
  return {
    origin: 'agent' as const,
    meetingPageId: input.meetingPageId,
    transcriptPageId: anchor?.transcriptPageId ?? null,
    lineNo: anchor === null ? null : input.line,
    excerpt: anchor?.excerpt ?? null,
    statedDue: input.due,
  };
}

export async function proposeMeetingTask(
  db: Database,
  actor: Principal,
  input: AgentTask,
  write: ProposalWrite,
): Promise<TaskProposed> {
  const meeting = await readableMeeting(db, actor, input.meetingPageId, write.at);
  if (meeting === null) return { ok: false, reason: 'meeting_not_found' };
  const anchor = await anchorOf(db, actor, input, write.at);
  if (anchor === 'missing') {
    return { ok: false, reason: 'invalid_value', detail: { line: input.line } };
  }
  const taskId = write.newId();
  const suggested = await suggestTask(db, actor, taskOf(input, meeting)(taskId, anchor), write);
  if (!suggested.ok) return suggested;
  const recorded = { taskId, recordedBy: actor.identity, recordedAt: write.at };
  await recordMeetingOrigin(db, { ...originOf(input, anchor), ...recorded });
  return { ok: true, taskId };
}
