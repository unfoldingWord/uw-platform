import { recordingStateSchema, type ChannelSentenceKey, type RecordingState } from '@uw/contracts';
import type { Principal } from '@uw/core/principal';
import type { Database } from '@uw/db/client';
import type { ChannelNotice } from '@uw/harness';
import {
  eventRow,
  eventsWithZoomId,
  pauseSource,
  sourceById,
  type CalendarSource,
} from '../calendar/events.ts';
import { topicOfPage } from '../chat/topics.ts';
import { recordingKey, type RecordingStore } from '../recordings/store.ts';
import type { ZoomRecordingSet, ZoomRecordings } from '../zoom/client.ts';
import { hintedMeeting, joinZoomRecording } from './attachments.ts';
import { meetingActing, recordingSourceHolds, watcherActing } from './authority.ts';
import { meetingForEvent } from './event-meetings.ts';
import { soleMatch, ZOOM_JOIN_WINDOW_MS } from './joins.ts';
import {
  changeRecording,
  claimCopy,
  copyableOf,
  publishCopy,
  recordingById,
  recordingsOfZoom,
  releaseCopy,
  upsertPendingRecordings,
  type ReleasedCopy,
} from './recordings.ts';
import { meetingByPage, meetingByZoom, type MeetingRow } from './store.ts';
import { importTranscript, type TranscriptOutcome } from './transcripts.ts';

export type ArtifactsDeps = {
  readonly db: Database;
  readonly zoom: ZoomRecordings | null;
  readonly store: RecordingStore | null;
  readonly announce: ((notice: ChannelNotice) => Promise<unknown>) | null;
  readonly now: () => Date;
  readonly newId: () => string;
  readonly traceId: string;
};

export type ArtifactsStart = {
  readonly zoomMeetingUuid: string;
  readonly meetingPageId: string | null;
};

export type ArtifactsStep = <T>(
  name: string,
  work: () => Promise<T>,
  kind: 'record' | 'copy',
) => Promise<T>;

type Resolved =
  | {
      readonly outcome: 'resolved';
      readonly meetingPageId: string;
      readonly startedAt: string | null;
    }
  | { readonly outcome: 'unmatched' | 'not_permitted' | 'refused' | 'unreachable' | 'not_found' };

async function sourceOf(db: Database, meeting: MeetingRow): Promise<CalendarSource | null> {
  if (meeting.calendarEventRowId === null) return null;
  const event = await eventRow(db, meeting.calendarEventRowId);
  return event === null ? null : sourceById(db, event.sourceId);
}

async function actorFor(deps: ArtifactsDeps, meeting: MeetingRow): Promise<Principal | null> {
  const at = deps.now();
  const actor = await meetingActing(deps.db, meeting, await sourceOf(deps.db, meeting), at);
  if (actor === null) return null;
  return (await recordingSourceHolds(deps.db, meeting, at)) ? actor : null;
}

async function viaEvent(deps: ArtifactsDeps, set: ZoomRecordingSet): Promise<MeetingRow | null> {
  if (set.startedAt === null) return null;
  const around = {
    from: new Date(set.startedAt.getTime() - ZOOM_JOIN_WINDOW_MS),
    to: new Date(set.startedAt.getTime() + ZOOM_JOIN_WINDOW_MS),
  };
  const event = soleMatch(await eventsWithZoomId(deps.db, set.meetingId, around), set.startedAt);
  const source = event === null ? null : await sourceById(deps.db, event.sourceId);
  if (event === null || source === null || source.pausedReason !== null) return null;
  const watcher = await watcherActing(deps.db, source, deps.now());
  if (watcher === null) {
    await pauseSource(deps.db, source.id);
    return null;
  }
  const join = { source, watcher, event, platformMeetingPageId: null, create: 'always' } as const;
  return meetingForEvent(deps, join);
}

async function meetingFor(
  deps: ArtifactsDeps,
  set: ZoomRecordingSet,
  hint: string | null,
): Promise<MeetingRow | null | 'not_permitted'> {
  if (hint !== null) return hintedMeeting(deps.db, set, hint, deps.now());
  const keys = { uuid: set.uuid, meetingId: set.meetingId, startedAt: set.startedAt };
  return (await meetingByZoom(deps.db, keys)) ?? viaEvent(deps, set);
}

async function resolveZoomMeeting(
  deps: ArtifactsDeps & { readonly zoom: ZoomRecordings },
  start: ArtifactsStart,
): Promise<Resolved> {
  const listed = await deps.zoom.recordingsOf(start.zoomMeetingUuid);
  if (!listed.ok) return { outcome: listed.reason };
  const set = listed.value;
  await upsertPendingRecordings(deps.db, set, { newId: deps.newId, at: deps.now() });
  const meeting = await meetingFor(deps, set, start.meetingPageId);
  if (meeting === 'not_permitted') return { outcome: 'not_permitted' };
  if (meeting === null) return { outcome: 'unmatched' };
  if ((await actorFor(deps, meeting)) === null) return { outcome: 'not_permitted' };
  if ((await joinZoomRecording(deps.db, set, meeting)) === 'conflict')
    return { outcome: 'not_permitted' };
  return {
    outcome: 'resolved',
    meetingPageId: meeting.pageId,
    startedAt: set.startedAt?.toISOString() ?? null,
  };
}

async function stateNow(deps: ArtifactsDeps, id: string): Promise<RecordingState> {
  const row = await recordingById(deps.db, id);
  return row === null ? 'failed' : recordingStateSchema.parse(row.state);
}

async function released(
  deps: ArtifactsDeps,
  id: string,
  attempt: string,
  change: ReleasedCopy,
): Promise<RecordingState> {
  if (await releaseCopy(deps.db, id, attempt, change)) return change.state;
  return stateNow(deps, id);
}

function refusedPut(reason: 'too_large' | 'failed'): ReleasedCopy {
  return reason === 'too_large'
    ? { state: 'too_large' }
    : { state: 'failed', failureReason: reason };
}

async function streamed(
  deps: ArtifactsDeps & { readonly zoom: ZoomRecordings; readonly store: RecordingStore },
  recording: { readonly id: string; readonly zoomMeetingUuid: string; readonly zoomFileId: string },
  meetingPageId: string,
): Promise<RecordingState> {
  const attempt = deps.newId();
  if (!(await claimCopy(deps.db, recording.id, { attempt, at: deps.now() })))
    return stateNow(deps, recording.id);
  const opened = await deps.zoom.open(recording.zoomMeetingUuid, recording.zoomFileId);
  if (!opened.ok)
    return released(deps, recording.id, attempt, { state: 'failed', failureReason: opened.reason });
  const key = recordingKey(meetingPageId, recording.id, attempt);
  const { stream, length, contentType } = opened.value;
  const put = await deps.store.putStream(key, stream, length, contentType);
  if (!put.ok) return released(deps, recording.id, attempt, refusedPut(put.reason));
  const stored = { r2Key: key, ...put.value, at: deps.now() };
  if (await publishCopy(deps.db, recording.id, attempt, stored)) return 'stored';
  await deps.store.remove(key);
  return stateNow(deps, recording.id);
}

async function copyRecording(
  deps: ArtifactsDeps,
  recordingId: string,
): Promise<RecordingState | 'not_permitted'> {
  const recording = await recordingById(deps.db, recordingId);
  if (recording === null) return 'failed';
  const state = recordingStateSchema.parse(recording.state);
  if (state === 'stored' || state === 'too_large') return state;
  const meeting =
    recording.meetingPageId === null ? null : await meetingByPage(deps.db, recording.meetingPageId);
  if (meeting === null) return state;
  if ((await actorFor(deps, meeting)) === null) return 'not_permitted';
  const { zoom, store } = deps;
  if (zoom === null || store === null) {
    const unwired = await changeRecording(
      deps.db,
      recording.id,
      { state: 'not_wired' },
      deps.now(),
    );
    return unwired ? 'not_wired' : stateNow(deps, recording.id);
  }
  return streamed({ ...deps, zoom, store }, recording, meeting.pageId);
}

async function transcriptFor(
  deps: ArtifactsDeps & { readonly zoom: ZoomRecordings },
  meetingPageId: string,
  source: { readonly uuid: string; readonly startedAt: Date | null },
): Promise<TranscriptOutcome> {
  const meeting = await meetingByPage(deps.db, meetingPageId);
  if (meeting === null) return { outcome: 'meeting_not_found' };
  const actor = await actorFor(deps, meeting);
  if (actor === null) return { outcome: 'not_permitted' };
  return importTranscript(deps, actor, meeting, source);
}

async function announced(
  deps: ArtifactsDeps,
  pageId: string,
  sentence: ChannelSentenceKey,
  path: string,
) {
  const topic = await topicOfPage(deps.db, pageId);
  if (topic === null || deps.announce === null) return false;
  await deps.announce({
    jdArea: topic.jdArea,
    topic: topic.topic,
    sentence,
    path,
    traceId: deps.traceId,
  });
  return true;
}

async function announceArtifacts(
  deps: ArtifactsDeps,
  meetingPageId: string,
  transcript: TranscriptOutcome,
): Promise<number> {
  const meeting = await meetingByPage(deps.db, meetingPageId);
  if (meeting === null || (await actorFor(deps, meeting)) === null) return 0;
  let sent = 0;
  if (await announced(deps, meetingPageId, 'meeting_page_ready', `/pages/${meetingPageId}`))
    sent += 1;
  if (transcript.outcome === 'created') {
    const path = `/pages/${transcript.pageId}`;
    if (await announced(deps, meetingPageId, 'transcript_ready', path)) sent += 1;
  }
  return sent;
}

async function markUnwired(deps: ArtifactsDeps, uuid: string): Promise<number> {
  let marked = 0;
  for (const recording of await copyableOf(deps.db, uuid)) {
    const at = deps.now();
    if (await changeRecording(deps.db, recording.id, { state: 'not_wired' }, at)) marked += 1;
  }
  return marked;
}

async function copyTargets(deps: ArtifactsDeps, uuid: string): Promise<readonly string[]> {
  const rows = await recordingsOfZoom(deps.db, uuid);
  return rows
    .filter(
      (row) =>
        row.meetingPageId !== null &&
        ['pending', 'copying', 'failed', 'not_wired'].includes(row.state),
    )
    .map((row) => row.id);
}

export type ArtifactsOutcome =
  | 'finished'
  | 'not_wired'
  | 'unmatched'
  | 'not_permitted'
  | 'refused'
  | 'unreachable'
  | 'not_found';

async function afterResolve(
  deps: ArtifactsDeps & { readonly zoom: ZoomRecordings },
  resolved: Extract<Resolved, { outcome: 'resolved' }>,
  step: ArtifactsStep,
  uuid: string,
): Promise<ArtifactsOutcome> {
  for (const recordingId of await step('targets', () => copyTargets(deps, uuid), 'record')) {
    await step(`copy-${recordingId}`, () => copyRecording(deps, recordingId), 'copy');
  }
  const startedAt = resolved.startedAt === null ? null : new Date(resolved.startedAt);
  const transcript = await step(
    'transcript',
    () => transcriptFor(deps, resolved.meetingPageId, { uuid, startedAt }),
    'record',
  );
  await step(
    'announce',
    () => announceArtifacts(deps, resolved.meetingPageId, transcript),
    'record',
  );
  return 'finished';
}

export async function runMeetingArtifacts(
  deps: ArtifactsDeps,
  start: ArtifactsStart,
  step: ArtifactsStep,
): Promise<ArtifactsOutcome> {
  const { zoom } = deps;
  if (zoom === null) {
    await step('unwired', () => markUnwired(deps, start.zoomMeetingUuid), 'record');
    return 'not_wired';
  }
  const wired = { ...deps, zoom };
  const resolved = await step('resolve', () => resolveZoomMeeting(wired, start), 'record');
  if (resolved.outcome !== 'resolved') return resolved.outcome;
  return afterResolve(wired, resolved, step, start.zoomMeetingUuid);
}
