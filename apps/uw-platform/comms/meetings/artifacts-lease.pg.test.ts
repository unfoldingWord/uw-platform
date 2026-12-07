import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createClient, type Database } from '@uw/db/client';
import { meetingRecordings, meetings } from '@uw/db/schema';
import { createMigratedDatabase } from '@uw/db/test-database';
import { seedPage } from '@uw/db/test-seed';
import { AREA, NOW, emailOf, joinDeps, rigOf } from '../../testing/meetings-rig.ts';
import { testServer, withAppDatabase } from '../../testing/postgres.ts';
import { memoryRecordings, type RecordingStore } from '../recordings/store.ts';
import { memoryZoom } from '../testing/memory-zoom.ts';
import type { ZoomWorld } from '../testing/zoom-contract.ts';
import type { ZoomRecordings } from '../zoom/client.ts';
import { runMeetingArtifacts, type ArtifactsDeps, type ArtifactsStep } from './artifacts.ts';
import {
  changeRecording,
  claimCopy,
  COPY_LEASE_MS,
  publishCopy,
  recordingById,
  releaseCopy,
  retryableRecording,
} from './recordings.ts';

const UUID = 'lease-zoom-uuid==';
const FILE = 'file-audio-lease';
const AUDIO = new TextEncoder().encode('audio bytes');
const SHA = '0'.repeat(64);

const world: ZoomWorld = {
  meetings: [
    {
      uuid: UUID,
      meetingId: 81234567890,
      hostEmail: 'ana@unfoldingword.org',
      topic: 'Translation sync',
      startTime: '2026-11-20T15:20:00Z',
      files: [{ fileId: FILE, fileType: 'M4A', recordingType: 'audio_only', bytes: AUDIO }],
    },
  ],
};

const fromZoom = { zoomMeetingUuid: UUID, meetingPageId: null };

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('the value exists');
  return value;
}

async function seededRecording(db: Database): Promise<string> {
  const rig = await rigOf(db);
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
    createdBy: rig.ana.identity,
    createdAt: NOW,
    zoomMeetingUuid: UUID,
    zoomMeetingId: '81234567890',
  });
  const id = randomUUID();
  await db.insert(meetingRecordings).values({
    id,
    meetingPageId: pageId,
    zoomMeetingUuid: UUID,
    zoomFileId: FILE,
    fileKind: 'audio',
    contentType: 'audio/mp4',
    bytes: AUDIO.byteLength,
    state: 'pending',
    hostEmail: emailOf(rig.ana),
    recordedFrom: new Date('2026-11-20T15:20:00.000Z'),
    recordedTo: new Date('2026-11-20T16:20:00.000Z'),
  });
  return id;
}

type Gated = {
  readonly store: RecordingStore;
  readonly keys: string[];
  readonly parked: Promise<void>;
  readonly release: () => void;
};

const broken = (): ReadableStream<Uint8Array> =>
  new ReadableStream<Uint8Array>({ pull: (controller) => controller.error(new Error('hung up')) });

function gated(inner: RecordingStore, failFirst: boolean): Gated {
  const keys: string[] = [];
  let release = (): void => undefined;
  let arrived = (): void => undefined;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const parked = new Promise<void>((resolve) => (arrived = resolve));
  const store: RecordingStore = {
    ...inner,
    putStream: async (key, stream, length, contentType) => {
      keys.push(key);
      if (keys.length > 1) return inner.putStream(key, stream, length, contentType);
      arrived();
      await gate;
      if (!failFirst) return inner.putStream(key, stream, length, contentType);
      const put = await inner.putStream(key, broken(), length, contentType);
      await inner.remove(key);
      return put;
    },
  };
  return { store, keys, parked, release };
}

type Clock = { at: Date };

function counting(): { readonly zoom: ZoomRecordings; readonly opens: string[] } {
  const real = memoryZoom(world).zoom;
  const opens: string[] = [];
  const zoom: ZoomRecordings = {
    ...real,
    open: async (uuid, fileId) => {
      opens.push(fileId);
      return real.open(uuid, fileId);
    },
  };
  return { zoom, opens };
}

function runDeps(db: Database, zoom: ZoomRecordings, store: RecordingStore, clock: Clock) {
  const run: ArtifactsDeps = { ...joinDeps(db), zoom, store, announce: null, now: () => clock.at };
  return run;
}

function recordingStep(results: Map<string, unknown>): ArtifactsStep {
  return async (name, work) => {
    const value = await work();
    results.set(name, value);
    return JSON.parse(JSON.stringify(value));
  };
}

async function provesHeldCopyNotRepeated(db: Database): Promise<void> {
  const id = await seededRecording(db);
  const clock = { at: NOW };
  const shared = memoryRecordings();
  const held = gated(shared, false);
  const first = runMeetingArtifacts(
    runDeps(db, counting().zoom, held.store, clock),
    fromZoom,
    recordingStep(new Map()),
  );
  await held.parked;
  const second = counting();
  const results = new Map<string, unknown>();
  const outcome = await runMeetingArtifacts(
    runDeps(db, second.zoom, held.store, clock),
    fromZoom,
    recordingStep(results),
  );
  expect([outcome, results.get(`copy-${id}`), second.opens, held.keys.length]).toEqual([
    'finished',
    'copying',
    [],
    1,
  ]);
  held.release();
  expect(await first).toBe('finished');
  const row = must(await recordingById(db, id));
  expect([row.state, row.r2Key, row.copyAttempt, row.copyLeaseUntil]).toEqual([
    'stored',
    held.keys[0],
    null,
    null,
  ]);
  expect(await shared.open(must(held.keys[0]), null)).not.toBeNull();
}

function provesExpiredAttemptHarmless(failFirst: boolean) {
  return async (db: Database): Promise<void> => {
    const id = await seededRecording(db);
    const clock = { at: NOW };
    const held = gated(memoryRecordings(), failFirst);
    const step = recordingStep(new Map());
    const first = runMeetingArtifacts(
      runDeps(db, counting().zoom, held.store, clock),
      fromZoom,
      step,
    );
    await held.parked;
    clock.at = new Date(NOW.getTime() + COPY_LEASE_MS + 1);
    await runMeetingArtifacts(runDeps(db, counting().zoom, held.store, clock), fromZoom, step);
    const won = must(await recordingById(db, id));
    const [loser, winner] = [must(held.keys[0]), must(held.keys[1])];
    expect([won.state, won.r2Key, loser === winner]).toEqual(['stored', winner, false]);
    held.release();
    await first;
    expect(must(await recordingById(db, id))).toEqual(won);
    expect(await held.store.open(loser, null)).toBeNull();
    const opened = must(await held.store.open(winner, null));
    expect(await new Response(opened.body).text()).toBe('audio bytes');
  };
}

async function provesOneClaimAcrossConnections(): Promise<void> {
  const database = await createMigratedDatabase(testServer ?? '');
  const first = createClient(database.connectionString);
  const second = createClient(database.connectionString);
  try {
    const id = await seededRecording(first);
    let racing: Promise<boolean> = Promise.resolve(true);
    const won = await first.transaction(async (tx) => {
      const claimed = await claimCopy(tx, id, { attempt: randomUUID(), at: NOW });
      racing = claimCopy(second, id, { attempt: randomUUID(), at: NOW });
      await waitedOnLock(first);
      return claimed;
    });
    expect([won, await racing]).toEqual([true, false]);
  } finally {
    await first.$client.end();
    await second.$client.end();
    await database.drop();
  }
}

async function waitedOnLock(db: Database): Promise<void> {
  for (let tries = 0; tries < 10_000; tries += 1) {
    const rows = await db.$client`
      SELECT 1 FROM pg_stat_activity
      WHERE wait_event_type = 'Lock' AND query LIKE 'update "meeting_recordings"%'`;
    if (rows.length > 0) return;
  }
  throw new Error('the second claim never waited on the row lock');
}

async function provesRetryKeepsLease(db: Database): Promise<void> {
  const id = await seededRecording(db);
  const holder = randomUUID();
  expect(await claimCopy(db, id, { attempt: holder, at: NOW })).toBe(true);
  expect(await retryableRecording(db, id)).toBe(true);
  expect(await claimCopy(db, id, { attempt: randomUUID(), at: NOW })).toBe(false);
  expect(await changeRecording(db, id, { state: 'not_wired' }, NOW)).toBe(false);
  const expired = new Date(NOW.getTime() + COPY_LEASE_MS);
  const next = randomUUID();
  expect(await claimCopy(db, id, { attempt: next, at: expired })).toBe(true);
  const failed = { state: 'failed', failureReason: 'refused' } as const;
  expect(await releaseCopy(db, id, holder, failed)).toBe(false);
  const stored = { r2Key: 'recordings/x', sha256: SHA, bytes: 11, at: expired };
  expect(await publishCopy(db, id, holder, stored)).toBe(false);
  expect(must(await recordingById(db, id)).copyAttempt).toBe(next);
  expect(await publishCopy(db, id, next, stored)).toBe(true);
  expect(await releaseCopy(db, id, next, failed)).toBe(false);
  const row = must(await recordingById(db, id));
  expect([row.state, row.r2Key, row.copyAttempt]).toEqual(['stored', 'recordings/x', null]);
}

describe.skipIf(!testServer)('F3 one copy of a recording at a time', () => {
  it('CM-9 a second run does not copy a recording another run holds', () =>
    withAppDatabase(provesHeldCopyNotRepeated));
  it('an attempt whose lease expired cannot publish or delete the winner', async () => {
    await withAppDatabase(provesExpiredAttemptHarmless(false));
    await withAppDatabase(provesExpiredAttemptHarmless(true));
  });
  it('two claims on separate connections, one wins', provesOneClaimAcrossConnections);
  it('retry during a live copy does not open a second copy, and a stale attempt writes nothing', () =>
    withAppDatabase(provesRetryKeepsLease));
});
