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
import { meetingActing, watcherActing } from './authority.ts';
import { meetingForEvent } from './event-meetings.ts';
import { soleMatch, ZOOM_JOIN_WINDOW_MS } from './joins.ts';
import {
  attachRecordings,
  changeRecording,
  copyableOf,
  recordingById,
  recordingsOfZoom,
  upsertPendingRecordings,
} from './recordings.ts';
import { meetingByPage, meetingByZoom, setZoomKeys, type MeetingRow } from './store.ts';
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
  return meetingActing(deps.db, meeting, await sourceOf(deps.db, meeting), deps.now());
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

async function meetingFor(deps: ArtifactsDeps, set: ZoomRecordingSet, hint: string | null) {
  if (hint !== null) return meetingByPage(deps.db, hint);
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
  if (meeting === null) return { outcome: 'unmatched' };
  if ((await actorFor(deps, meeting)) === null) return { outcome: 'not_permitted' };
  await setZoomKeys(deps.db, meeting.pageId, {
    uuid: set.uuid,
    meetingId: set.meetingId,
    startedAt: set.startedAt,
  });
  await attachRecordings(deps.db, set.uuid, meeting.pageId);
  return {
    outcome: 'resolved',
    meetingPageId: meeting.pageId,
    startedAt: set.startedAt?.toISOString() ?? null,
  };
}

async function streamed(
  deps: ArtifactsDeps & { readonly zoom: ZoomRecordings; readonly store: RecordingStore },
  recording: { readonly id: string; readonly zoomMeetingUuid: string; readonly zoomFileId: string },
  meetingPageId: string,
): Promise<RecordingState> {
  await changeRecording(deps.db, recording.id, { state: 'copying' });
  const opened = await deps.zoom.open(recording.zoomMeetingUuid, recording.zoomFileId);
  if (!opened.ok) {
    await changeRecording(deps.db, recording.id, { state: 'failed', failureReason: opened.reason });
    return 'failed';
  }
  const key = recordingKey(meetingPageId, recording.id);
  const { stream, length, contentType } = opened.value;
  const put = await deps.store.putStream(key, stream, length, contentType);
  if (!put.ok) {
    const change =
      put.reason === 'too_large'
        ? { state: 'too_large' as const }
        : { state: 'failed' as const, failureReason: put.reason };
    await changeRecording(deps.db, recording.id, change);
    return change.state;
  }
  const stored = { state: 'stored' as const, r2Key: key, ...put.value, at: deps.now() };
  await changeRecording(deps.db, recording.id, stored);
  return 'stored';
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
    await changeRecording(deps.db, recording.id, { state: 'not_wired' });
    return 'not_wired';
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
    if (await changeRecording(deps.db, recording.id, { state: 'not_wired' })) marked += 1;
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
