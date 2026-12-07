import type { Context } from 'hono';
import type { z } from 'zod';
import {
  commsCommandSchemas,
  type CommsCommandName,
  type ErrorReason,
  type Outcome,
} from '@uw/contracts';
import type { Principal } from '@uw/core/principal';
import type { Database } from '@uw/db/client';
import type { AppDeps, AppEnv } from '../deps.ts';
import { toOutcome } from '../http/commands.ts';
import type { DatabaseHandle } from '../database.ts';
import { zulipConfigOf } from '../notify/zulip/config.ts';
import { notifierOf } from '../ports/notifier.ts';
import { confirmTask, dismissTask } from '../tasks/confirm.ts';
import {
  decideLinkSuggestion,
  requestMeetingAssist,
  undoMeetingLink,
  type AssistCommandDeps,
} from './assist/commands.ts';
import { calendarApi } from './calendar/client.ts';
import { calendarConfigOf } from './calendar/config.ts';
import { chatDirectory } from './chat/directory.ts';
import { checkChannelNow } from './chat/drift.ts';
import { linkTopic, unlinkTopic } from './chat/topics.ts';
import { captureLineAsDecision, suggestTaskFromLine } from './lines.ts';
import {
  meetingCommands,
  type MeetingCommandDeps,
  type MeetingCommandName,
} from './meetings/commands.ts';

type CommsRequest = {
  readonly c: Context<AppEnv>;
  readonly database: DatabaseHandle;
  readonly actor: Principal;
  readonly deps: AppDeps;
};

type Answer = { readonly ok: true } | { readonly ok: false; readonly reason: ErrorReason };

const schemas = commsCommandSchemas;

export type CommsRun = (request: CommsRequest, body: unknown) => Promise<Outcome | null>;

function answerOf(result: Answer): Answer {
  return result.ok ? { ok: true } : { ok: false, reason: result.reason };
}

function command<S extends z.ZodType<{ readonly requestId: string }>>(
  name: CommsCommandName,
  schema: S,
  run: (request: CommsRequest, command: z.infer<S>) => Promise<Answer>,
): readonly [string, CommsRun] {
  return [
    name,
    async (request, body) => {
      const parsed = schema.safeParse(body);
      if (!parsed.success) return null;
      return toOutcome(parsed.data.requestId, answerOf(await run(request, parsed.data)));
    },
  ];
}

function db(request: CommsRequest): Database {
  return request.database.db;
}

function now(request: CommsRequest): Date {
  return request.c.get('now');
}

function write(request: CommsRequest) {
  return { traceId: request.c.get('traceId'), at: now(request), newId: request.deps.newId };
}

function meetingDeps(request: CommsRequest): MeetingCommandDeps {
  const { c, deps } = request;
  const config = calendarConfigOf(c.env);
  const clock = () => now(request);
  const outbound = { fetcher: deps.fetch, timers: deps.timers, now: clock };
  return {
    db: db(request),
    calendar: config === null ? null : calendarApi(config.serviceAccount, outbound),
    appOrigin: c.env.APP_ORIGIN ?? null,
    now: clock,
    newId: deps.newId,
    traceId: c.get('traceId'),
    watchToken: config?.watchToken ?? null,
    pushAddress: c.env.GOOGLE_CALENDAR_PUSH_URL ?? null,
    artifacts: c.env.MEETING_ARTIFACTS ?? null,
  };
}

function assistDeps(request: CommsRequest): AssistCommandDeps {
  return {
    db: db(request),
    now: () => now(request),
    traceId: request.c.get('traceId'),
    assist: request.c.env.MEETING_ASSIST ?? null,
  };
}

function meetingCommand(
  name: MeetingCommandName,
  schema: z.ZodType<{ readonly requestId: string }>,
): readonly [string, CommsRun] {
  return command(name, schema, async (request, typed) => {
    const run = meetingCommands.get(name);
    if (run === undefined) return { ok: false, reason: 'not_wired' };
    return run(meetingDeps(request), request.actor, typed);
  });
}

async function announceLinked(
  request: CommsRequest,
  link: { jdArea: string; topic: string; pageId: string },
) {
  const { c, deps, database } = request;
  const notifier = notifierOf(c.env, database, deps.sink, deps.fetch);
  await notifier.announce({
    jdArea: link.jdArea,
    topic: link.topic,
    sentence: 'topic_linked',
    path: `/pages/${link.pageId}`,
    traceId: c.get('traceId'),
  });
}

const linkTopicRun = command('link_topic', schemas.link_topic, async (request, typed) => {
  const config = zulipConfigOf(request.c.env);
  const linked = await linkTopic(db(request), request.actor, typed, { config, at: now(request) });
  if (!linked.ok) return linked;
  await announceLinked(request, linked.link);
  return { ok: true };
});

const checkNowRun = command('check_channel_now', schemas.check_channel_now, (request, typed) => {
  const config = zulipConfigOf(request.c.env);
  const outbound = { fetcher: request.deps.fetch, timers: request.deps.timers };
  const directory = config === null ? null : chatDirectory(config, outbound);
  const drift = { config, directory, newId: request.deps.newId, at: now(request) };
  return checkChannelNow(db(request), request.actor, typed, drift);
});

export const commsRuns: ReadonlyMap<string, CommsRun> = new Map<string, CommsRun>([
  meetingCommand('create_meeting', schemas.create_meeting),
  meetingCommand('retry_calendar_event', schemas.retry_calendar_event),
  meetingCommand('set_meeting_entity', schemas.set_meeting_entity),
  meetingCommand('map_speaker', schemas.map_speaker),
  meetingCommand('watch_calendar', schemas.watch_calendar),
  meetingCommand('unwatch_calendar', schemas.unwatch_calendar),
  meetingCommand('attach_recording', schemas.attach_recording),
  meetingCommand('retry_recording_copy', schemas.retry_recording_copy),
  linkTopicRun,
  command('unlink_topic', schemas.unlink_topic, (request, typed) =>
    unlinkTopic(db(request), request.actor, typed, { at: now(request) }),
  ),
  checkNowRun,
  command('decide_link_suggestion', schemas.decide_link_suggestion, (request, typed) =>
    decideLinkSuggestion(assistDeps(request), request.actor, typed),
  ),
  command('undo_meeting_link', schemas.undo_meeting_link, (request, typed) =>
    undoMeetingLink(assistDeps(request), request.actor, typed),
  ),
  command('request_meeting_assist', schemas.request_meeting_assist, (request, typed) =>
    requestMeetingAssist(assistDeps(request), request.actor, typed),
  ),
  command('confirm_task', schemas.confirm_task, (request, typed) =>
    confirmTask(db(request), request.actor, typed, write(request)),
  ),
  command('dismiss_task', schemas.dismiss_task, (request, typed) =>
    dismissTask(db(request), request.actor, typed, write(request)),
  ),
  command('suggest_task_from_line', schemas.suggest_task_from_line, (request, typed) =>
    suggestTaskFromLine(db(request), request.actor, typed, write(request)),
  ),
  command('capture_line_as_decision', schemas.capture_line_as_decision, (request, typed) =>
    captureLineAsDecision(db(request), request.actor, typed, write(request)),
  ),
]);
