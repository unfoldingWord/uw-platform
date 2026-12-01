import { z } from 'zod';
import {
  commsCommandSchemas,
  transcriptFrontmatterSchema,
  type CommsCommandName,
  type CommsCommandOf,
} from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Transaction } from '@uw/db/client';
import { readPage } from '../../pages/store.ts';
import { setTranscriptSpeakers } from '../../pages/transcript-pages.ts';
import { personById } from '../../people/directory.ts';
import { unwatchCalendar, watchCalendar, type WatchDeps } from '../calendar/watch.ts';
import type { ArtifactsStarter } from '../zoom/inbound.ts';
import {
  createMeeting,
  retryCalendarEvent,
  type CreateDeps,
  type MeetingCommandResult,
} from './create.ts';
import { attachZoomRecording } from './attachments.ts';
import { holdsRecordingSource } from './authority.ts';
import { recordingById, retryableRecording } from './recordings.ts';
import { lockedMeeting, meetingByPage, setSeriesEntity, writeEntity } from './store.ts';

export type MeetingCommandDeps = CreateDeps &
  Pick<WatchDeps, 'watchToken' | 'pushAddress'> & { readonly artifacts: ArtifactsStarter | null };

export type MeetingCommandName = Extract<
  CommsCommandName,
  | 'create_meeting'
  | 'retry_calendar_event'
  | 'set_meeting_entity'
  | 'map_speaker'
  | 'watch_calendar'
  | 'unwatch_calendar'
  | 'attach_recording'
  | 'retry_recording_copy'
>;

type Run<N extends MeetingCommandName> = (
  deps: MeetingCommandDeps,
  actor: Principal,
  command: CommsCommandOf<N>,
) => Promise<MeetingCommandResult>;

function writes(actor: Principal, area: string, at: Date): boolean {
  return actor.kind === 'person' && can(actor, 'write', { kind: 'area', area }, at);
}

const setMeetingEntity: Run<'set_meeting_entity'> = async (deps, actor, command) => {
  const at = deps.now();
  const meeting = await meetingByPage(deps.db, command.meetingPageId);
  if (meeting === null) return { ok: false, reason: 'meeting_not_found' };
  if (!writes(actor, meeting.jdArea, at)) return { ok: false, reason: 'not_permitted' };
  const entity = command.entityPageId;
  if (entity !== null && (await readPage(deps.db, actor, entity, at)) === null) {
    return { ok: false, reason: 'page_not_found' };
  }
  const seriesId = await deps.db.transaction(async (tx) => {
    const locked = await lockedMeeting(tx, meeting.pageId);
    if (locked === null) return undefined;
    await writeEntity(tx, locked.pageId, { entityPageId: entity, join: 'person' });
    if (command.applyToSeries && locked.seriesId !== null) {
      await setSeriesEntity(tx, locked.seriesId, { entityPageId: entity, by: actor.identity, at });
    }
    return locked.seriesId;
  });
  if (seriesId === undefined) return { ok: false, reason: 'meeting_not_found' };
  return { ok: true, id: meeting.pageId, detail: seriesId };
};

const mapSpeaker: Run<'map_speaker'> = async (deps, actor, command) => {
  const page = await readPage(deps.db, actor, command.transcriptPageId, deps.now());
  const frontmatter = transcriptFrontmatterSchema.safeParse(page?.frontmatter);
  if (page?.type !== 'transcript' || !frontmatter.success)
    return { ok: false, reason: 'page_not_found' };
  const speakers = frontmatter.data.speakers;
  if (!speakers.some((speaker) => speaker.label === command.label))
    return { ok: false, reason: 'invalid_value' };
  if (
    command.personId !== null &&
    (await personById(deps.db, command.personId))?.status !== 'active'
  ) {
    return { ok: false, reason: 'person_not_found' };
  }
  const mapped = speakers.map((speaker) =>
    speaker.label === command.label ? { ...speaker, personId: command.personId } : speaker,
  );
  const saved = await setTranscriptSpeakers(
    deps.db,
    actor,
    { pageId: page.id, requestId: command.requestId, speakers: mapped },
    { traceId: deps.traceId, at: deps.now() },
  );
  return saved.ok ? { ok: true, id: page.id, detail: null } : { ok: false, reason: saved.reason };
};

async function startArtifacts(deps: MeetingCommandDeps, uuid: string, meetingPageId: string) {
  if (deps.artifacts === null) return 'not_wired';
  const params = { zoomMeetingUuid: uuid, meetingPageId, traceId: deps.traceId };
  await deps.artifacts.create({ id: deps.newId(), params });
  return 'started';
}

type Attached =
  | { readonly ok: true; readonly zoomMeetingUuid: string; readonly meetingPageId: string }
  | Extract<MeetingCommandResult, { readonly ok: false }>;

async function attachUnder(
  tx: Transaction,
  actor: Principal,
  command: CommsCommandOf<'attach_recording'>,
  at: Date,
): Promise<Attached> {
  const recording = await recordingById(tx, command.recordingId);
  if (recording === null) return { ok: false, reason: 'recording_not_found' };
  const meeting = await meetingByPage(tx, command.meetingPageId);
  if (meeting === null) return { ok: false, reason: 'meeting_not_found' };
  if (!writes(actor, meeting.jdArea, at) || !holdsRecordingSource(actor, recording.hostEmail, at)) {
    return { ok: false, reason: 'not_permitted' };
  }
  if (recording.meetingPageId !== null && recording.meetingPageId !== meeting.pageId) {
    return { ok: false, reason: 'invalid_value' };
  }
  const uuid = recording.zoomMeetingUuid;
  const attached = await attachZoomRecording(tx, uuid, meeting.pageId, actor.identity);
  if ('conflict' in attached) return { ok: false, reason: 'invalid_value' };
  return { ok: true, zoomMeetingUuid: uuid, meetingPageId: meeting.pageId };
}

const attach: Run<'attach_recording'> = async (deps, actor, command) => {
  const at = deps.now();
  const attached = await deps.db.transaction((tx) => attachUnder(tx, actor, command, at));
  if (!attached.ok) return attached;
  const started = await startArtifacts(deps, attached.zoomMeetingUuid, attached.meetingPageId);
  return { ok: true, id: command.recordingId, detail: started };
};

const retryCopy: Run<'retry_recording_copy'> = async (deps, actor, command) => {
  const recording = await recordingById(deps.db, command.recordingId);
  const meeting = recording?.meetingPageId
    ? await meetingByPage(deps.db, recording.meetingPageId)
    : null;
  if (recording === null || meeting === null) return { ok: false, reason: 'recording_not_found' };
  if (!writes(actor, meeting.jdArea, deps.now())) return { ok: false, reason: 'not_permitted' };
  if (recording.state === 'stored') return { ok: false, reason: 'recording_stored' };
  if (recording.state === 'too_large') return { ok: false, reason: 'recording_too_large' };
  await retryableRecording(deps.db, recording.id);
  const started = await startArtifacts(deps, recording.zoomMeetingUuid, meeting.pageId);
  return { ok: true, id: recording.id, detail: started };
};

const watch: Run<'watch_calendar'> = async (deps, actor, command) => {
  const watched = await watchCalendar(deps, actor, command);
  return watched.ok ? { ok: true, id: watched.sourceId, detail: watched.push } : watched;
};

const unwatch: Run<'unwatch_calendar'> = async (deps, actor, command) => {
  const unwatched = await unwatchCalendar(deps, actor, command);
  return unwatched.ok ? { ok: true, id: unwatched.sourceId, detail: null } : unwatched;
};

type AnyRun = (
  deps: MeetingCommandDeps,
  actor: Principal,
  raw: unknown,
) => Promise<MeetingCommandResult>;

function parsed<S extends z.ZodType>(
  schema: S,
  run: (
    deps: MeetingCommandDeps,
    actor: Principal,
    command: z.infer<S>,
  ) => Promise<MeetingCommandResult>,
): AnyRun {
  return async (deps, actor, raw) => {
    const command = schema.safeParse(raw);
    if (!command.success) return { ok: false, reason: 'malformed_command' };
    return run(deps, actor, command.data);
  };
}

const schemas = commsCommandSchemas;

export const meetingCommands: ReadonlyMap<MeetingCommandName, AnyRun> = new Map<
  MeetingCommandName,
  AnyRun
>([
  ['create_meeting', parsed(schemas.create_meeting, createMeeting)],
  ['retry_calendar_event', parsed(schemas.retry_calendar_event, retryCalendarEvent)],
  ['set_meeting_entity', parsed(schemas.set_meeting_entity, setMeetingEntity)],
  ['map_speaker', parsed(schemas.map_speaker, mapSpeaker)],
  ['watch_calendar', parsed(schemas.watch_calendar, watch)],
  ['unwatch_calendar', parsed(schemas.unwatch_calendar, unwatch)],
  ['attach_recording', parsed(schemas.attach_recording, attach)],
  ['retry_recording_copy', parsed(schemas.retry_recording_copy, retryCopy)],
]);
