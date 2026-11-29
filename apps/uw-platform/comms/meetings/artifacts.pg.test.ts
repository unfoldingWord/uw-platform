import { createHash, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { MAX_RECORDING_BYTES, type GoogleCalendarEvent } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { meetingRecordings, meetings, pages, roleGrants } from '@uw/db/schema';
import { seedPage } from '@uw/db/test-seed';
import { testServer, withAppDatabase } from '../../testing/postgres.ts';
import type { CalendarApi } from '../calendar/client.ts';
import { sourceById } from '../calendar/events.ts';
import { syncSource } from '../calendar/sync.ts';
import { memoryRecordings, type RecordingStore } from '../recordings/store.ts';
import { memoryCalendar } from '../testing/memory-calendar.ts';
import { memoryZoom } from '../testing/memory-zoom.ts';
import type { ZoomWorld } from '../testing/zoom-contract.ts';
import type { ZoomRecordings } from '../zoom/client.ts';
import { runMeetingArtifacts, type ArtifactsDeps, type ArtifactsStep } from './artifacts.ts';
import {
  AREA,
  NOW,
  ORIGIN,
  emailOf,
  idOf,
  joinDeps,
  rigOf,
  seedSource,
  type Rig,
} from '../../testing/meetings-rig.ts';

const CALENDAR = 'team@group.calendar.google.com';
const UUID = 'aDYlohsHRtCd4ii1uC2+hA==';
const LATER = new Date('2027-03-01T12:00:00.000Z');
const encoder = new TextEncoder();
const transcript = [
  'WEBVTT',
  '',
  '00:00:01.000 --> 00:00:04.000',
  'Ana Lima: Welcome, everyone.',
  '',
  '00:00:05.000 --> 00:00:08.000',
  'Ben: Thanks.',
  '',
  '00:00:09.000 --> 00:00:12.500',
  'Vic Mensah: Hello from outside the invite.',
].join('\n');

const world: ZoomWorld = {
  meetings: [
    {
      uuid: UUID,
      meetingId: 81234567890,
      hostEmail: 'ana@unfoldingword.org',
      topic: 'Translation sync',
      startTime: '2026-11-20T15:20:00Z',
      files: [
        {
          fileId: 'file-video-1',
          fileType: 'MP4',
          recordingType: 'speaker_view',
          bytes: encoder.encode('video bytes'),
        },
        {
          fileId: 'file-audio-1',
          fileType: 'M4A',
          recordingType: 'audio_only',
          bytes: encoder.encode('audio bytes'),
        },
        {
          fileId: 'file-transcript-1',
          fileType: 'TRANSCRIPT',
          recordingType: 'audio_transcript',
          bytes: encoder.encode(transcript),
        },
      ],
    },
  ],
};

const direct: ArtifactsStep = async (_name, work) => JSON.parse(JSON.stringify(await work()));

function zoomEvent(id: string, rig: Rig, start = '2026-11-20T15:00:00Z'): GoogleCalendarEvent {
  const hour = new Date(new Date(start).getTime() + 3_600_000).toISOString();
  return {
    id,
    status: 'confirmed',
    summary: 'Translation sync',
    location: 'https://us02web.zoom.us/j/81234567890',
    start: { dateTime: start },
    end: { dateTime: hour },
    organizer: { email: emailOf(rig.ana) },
    attendees: [{ email: emailOf(rig.ana) }, { email: emailOf(rig.ben) }],
  };
}

async function mirrored(db: Database, rig: Rig, events: readonly GoogleCalendarEvent[]) {
  const calendar: CalendarApi = memoryCalendar({
    pageSize: 5,
    calendars: [{ calendarId: CALENDAR, events }],
  }).calendar;
  const sourceId = await seedSource(db, { watcher: rig.ana, calendarId: CALENDAR });
  const source = await sourceById(db, sourceId);
  if (source === null) throw new Error('the source exists');
  await syncSource({ ...joinDeps(db, LATER), calendar, appOrigin: ORIGIN }, source, 5);
  expect(await db.select().from(meetings)).toEqual([]);
}

function deps(
  db: Database,
  zoom: ZoomRecordings | null,
  store: RecordingStore | null,
): ArtifactsDeps {
  return { ...joinDeps(db), zoom, store, announce: null };
}

async function recordings(db: Database) {
  return db.select().from(meetingRecordings).orderBy(meetingRecordings.zoomFileId);
}

function sha(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('the row exists');
  return value;
}

const fromZoom = { zoomMeetingUuid: UUID, meetingPageId: null };

async function provesSoleEventJoins(db: Database): Promise<void> {
  const rig = await rigOf(db);
  await mirrored(db, rig, [
    zoomEvent('evt-a', rig),
    zoomEvent('evt-far', rig, '2026-11-20T19:00:00Z'),
  ]);
  const run = deps(db, memoryZoom(world).zoom, memoryRecordings());
  expect(await runMeetingArtifacts(run, fromZoom, direct)).toBe('finished');
  const meeting = must((await db.select().from(meetings))[0]);
  expect([meeting.zoomMeetingUuid, meeting.zoomMeetingId]).toEqual([UUID, '81234567890']);
  expect(meeting.organizerPersonId).toBe(idOf(rig.ana));
  expect((await recordings(db)).map((row) => [row.zoomFileId, row.meetingPageId])).toEqual([
    ['file-audio-1', meeting.pageId],
    ['file-video-1', meeting.pageId],
  ]);
}

async function provesTwoEventsDoNotJoin(db: Database): Promise<void> {
  const rig = await rigOf(db);
  await mirrored(db, rig, [
    zoomEvent('evt-a', rig),
    zoomEvent('evt-b', rig, '2026-11-20T16:00:00Z'),
  ]);
  const run = deps(db, memoryZoom(world).zoom, memoryRecordings());
  expect(await runMeetingArtifacts(run, fromZoom, direct)).toBe('unmatched');
  expect(await db.select().from(meetings)).toEqual([]);
  expect((await recordings(db)).map((row) => [row.state, row.meetingPageId])).toEqual([
    ['pending', null],
    ['pending', null],
  ]);
}

function oversizeVideo(real: ZoomRecordings): ZoomRecordings {
  return {
    ...real,
    recordingsOf: async (uuid) => {
      const listed = await real.recordingsOf(uuid);
      if (!listed.ok) return listed;
      const bigger = { bytes: MAX_RECORDING_BYTES + 1 };
      const files = listed.value.files.map((file) =>
        file.kind === 'video' ? { ...file, ...bigger } : file,
      );
      return { ok: true, value: { ...listed.value, files } };
    },
  };
}

async function provesStreamedCopy(db: Database): Promise<void> {
  const rig = await rigOf(db);
  await mirrored(db, rig, [zoomEvent('evt-a', rig)]);
  const store = memoryRecordings();
  await runMeetingArtifacts(
    deps(db, oversizeVideo(memoryZoom(world).zoom), store),
    fromZoom,
    direct,
  );
  const rows = await recordings(db);
  const audio = must(rows.find((row) => row.fileKind === 'audio'));
  const video = must(rows.find((row) => row.fileKind === 'video'));
  expect([audio.state, audio.sha256, audio.bytes]).toEqual(['stored', sha('audio bytes'), 11]);
  expect(must(audio.r2Key).startsWith(`recordings/${must(audio.meetingPageId)}/${audio.id}/`)).toBe(
    true,
  );
  const opened = must(await store.open(must(audio.r2Key), null));
  expect(await new Response(opened.body).text()).toBe('audio bytes');
  expect([video.state, video.bytes, video.r2Key]).toEqual(['too_large', null, null]);
}

async function provesNoBucket(db: Database): Promise<void> {
  const rig = await rigOf(db);
  await mirrored(db, rig, [zoomEvent('evt-a', rig)]);
  await runMeetingArtifacts(deps(db, memoryZoom(world).zoom, null), fromZoom, direct);
  expect((await recordings(db)).map((row) => row.state)).toEqual(['not_wired', 'not_wired']);
}

const transcriptBodyText = [
  '**Ana Lima** [00:00:01] Welcome, everyone.',
  '**Ben** [00:00:05] Thanks.',
  '**Vic Mensah** [00:00:09] Hello from outside the invite.',
].join('\n');

async function provesTranscriptOnce(db: Database): Promise<void> {
  const rig = await rigOf(db);
  await mirrored(db, rig, [zoomEvent('evt-a', rig)]);
  const zoom = memoryZoom(world).zoom;
  await runMeetingArtifacts(deps(db, zoom, memoryRecordings()), fromZoom, direct);
  await runMeetingArtifacts(deps(db, zoom, memoryRecordings()), fromZoom, direct);
  const transcripts = await db.select().from(pages).where(eq(pages.type, 'transcript'));
  expect(transcripts).toHaveLength(1);
  const page = must(transcripts[0]);
  const meeting = must((await db.select().from(meetings))[0]);
  expect([page.parentId, page.bodyMd]).toEqual([meeting.pageId, transcriptBodyText]);
  expect(page.frontmatter).toMatchObject({
    meeting: meeting.pageId,
    source: 'zoom',
    sourceId: UUID,
    recordedAt: '2026-11-20T15:20:00.000Z',
    durationSeconds: 12,
    speakers: [
      { label: 'Ana Lima', personId: idOf(rig.ana) },
      { label: 'Ben', personId: null },
      { label: 'Vic Mensah', personId: null },
    ],
  });
}

async function seedMeetingBy(db: Database, createdBy: string): Promise<string> {
  const pageId = randomUUID();
  await seedPage(db, {
    id: pageId,
    type: 'meeting',
    status: 'active',
    jdArea: AREA,
    slug: `meeting-${pageId.slice(0, 8)}`,
    title: 'Translation sync',
    bodyMd: '',
    frontmatter: { timeZone: null },
  });
  await db.insert(meetings).values({
    pageId,
    jdArea: AREA,
    startsAt: new Date('2026-11-20T15:00:00.000Z'),
    endsAt: new Date('2026-11-20T16:00:00.000Z'),
    createdBy,
    createdAt: NOW,
  });
  return pageId;
}

async function provesNoStepWithoutWrite(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const pageId = await seedMeetingBy(db, rig.vic.identity);
  const start = { zoomMeetingUuid: UUID, meetingPageId: pageId };
  const run = deps(db, memoryZoom(world).zoom, null);
  expect(await runMeetingArtifacts(run, start, direct)).toBe('not_permitted');
  expect((await recordings(db)).map((row) => row.meetingPageId)).toEqual([null, null]);
  expect(await runMeetingArtifacts(deps(db, null, null), start, direct)).toBe('not_wired');
  expect((await recordings(db)).map((row) => row.state)).toEqual(['not_wired', 'not_wired']);
}

function counted(): { readonly store: RecordingStore; readonly puts: string[] } {
  const real = memoryRecordings();
  const puts: string[] = [];
  const store: RecordingStore = {
    ...real,
    putStream: async (key, stream, length, contentType) => {
      puts.push(key);
      return real.putStream(key, stream, length, contentType);
    },
  };
  return { store, puts };
}

async function provesUnjoinedHintRefused(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const pageId = await seedMeetingBy(db, rig.ana.identity);
  const { store, puts } = counted();
  const start = { zoomMeetingUuid: UUID, meetingPageId: pageId };
  expect(await runMeetingArtifacts(deps(db, memoryZoom(world).zoom, store), start, direct)).toBe(
    'not_permitted',
  );
  expect((await recordings(db)).map((row) => row.meetingPageId)).toEqual([null, null]);
  const meeting = must((await db.select().from(meetings))[0]);
  expect([meeting.zoomMeetingUuid, puts]).toEqual([null, []]);
}

type Lost = 'holds' | 'revoked' | 'host_changed';

async function attachedBy(db: Database, rig: Rig, lost: Lost): Promise<string> {
  const pageId = await seedMeetingBy(db, rig.ana.identity);
  const files = ['file-audio-1', 'file-video-1'];
  await db.insert(meetingRecordings).values(
    files.map((fileId, index) => ({
      id: randomUUID(),
      meetingPageId: pageId,
      attachedBy: rig.ben.identity,
      zoomMeetingUuid: UUID,
      zoomFileId: fileId,
      fileKind: index === 0 ? 'audio' : 'video',
      contentType: index === 0 ? 'audio/mp4' : 'video/mp4',
      bytes: 11,
      state: 'pending',
      hostEmail: lost === 'host_changed' && index === 1 ? emailOf(rig.vic) : emailOf(rig.ben),
      recordedFrom: new Date('2026-11-20T15:20:00.000Z'),
      recordedTo: new Date('2026-11-20T16:20:00.000Z'),
    })),
  );
  if (lost === 'revoked') {
    await db
      .update(roleGrants)
      .set({ revokedAt: new Date('2026-06-01T00:00:00.000Z') })
      .where(eq(roleGrants.personId, idOf(rig.ben)));
  }
  return pageId;
}

function provesAttacherMustHold(lost: Lost) {
  return async (db: Database): Promise<void> => {
    const rig = await rigOf(db);
    const pageId = await attachedBy(db, rig, lost);
    const { store, puts } = counted();
    const start = { zoomMeetingUuid: UUID, meetingPageId: pageId };
    const outcome = await runMeetingArtifacts(
      deps(db, memoryZoom(world).zoom, store),
      start,
      direct,
    );
    const states = (await recordings(db)).map((row) => row.state);
    if (lost === 'holds') {
      expect([outcome, states, puts.length]).toEqual(['finished', ['stored', 'stored'], 2]);
      return;
    }
    expect([outcome, states, puts]).toEqual(['not_permitted', ['pending', 'pending'], []]);
    expect(await db.select().from(pages).where(eq(pages.type, 'transcript'))).toEqual([]);
  };
}

describe.skipIf(!testServer)('#254 meeting artifacts', () => {
  it('CM-13 a zoom recording joins its event by zoom id within two hours, and not when two events match', async () => {
    await withAppDatabase(provesSoleEventJoins);
    await withAppDatabase(provesTwoEventsDoNotJoin);
  });
  it('CM-9 a recording streams to R2 with sha256, over the cap is too_large, no binding is not_wired', async () => {
    await withAppDatabase(provesStreamedCopy);
    await withAppDatabase(provesNoBucket);
  });
  it('the transcript page is created once from the VTT with speakers mapped, never guessed', () =>
    withAppDatabase(provesTranscriptOnce));
  it('a meeting whose creator lost write gets no step, and no Zoom configuration is not_wired', () =>
    withAppDatabase(provesNoStepWithoutWrite));
  it('a run naming a meeting the recording is not joined to, or whose attacher lost the source, attaches, keys and copies nothing', async () => {
    await withAppDatabase(provesUnjoinedHintRefused);
    await withAppDatabase(provesAttacherMustHold('holds'));
    await withAppDatabase(provesAttacherMustHold('revoked'));
    await withAppDatabase(provesAttacherMustHold('host_changed'));
  });
});
