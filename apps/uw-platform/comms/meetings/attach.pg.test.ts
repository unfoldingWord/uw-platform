import { randomUUID } from 'node:crypto';
import { asc, eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Principal } from '@uw/contracts';
import { advisoryLock, zoomRecordingKey } from '@uw/db/advisory-locks';
import type { Database } from '@uw/db/client';
import { meetingRecordings } from '@uw/db/schema';
import { personWith } from '../../testing/collections.ts';
import { AREA, ORIGIN, emailOf, idOf, joinDeps, rigOf } from '../../testing/meetings-rig.ts';
import { testServer, withAppDatabase } from '../../testing/postgres.ts';
import { meetingCommands, type MeetingCommandDeps, type MeetingCommandName } from './commands.ts';

type Started = { readonly zoomMeetingUuid: string; readonly meetingPageId: string | null };

function depsOf(db: Database, started: Started[]): MeetingCommandDeps {
  return {
    ...joinDeps(db),
    calendar: null,
    appOrigin: ORIGIN,
    watchToken: null,
    pushAddress: null,
    artifacts: {
      create: async (options) => {
        started.push(options.params);
      },
    },
  };
}

async function run(
  deps: MeetingCommandDeps,
  actor: Principal,
  name: MeetingCommandName,
  fields: Record<string, unknown>,
) {
  const command = meetingCommands.get(name);
  if (command === undefined) throw new Error('the command exists');
  return command(deps, actor, { command: name, requestId: randomUUID(), ...fields });
}

async function meetingIn(db: Database, actor: Principal, area: string): Promise<string> {
  const pageId = randomUUID();
  const made = await run(depsOf(db, []), actor, 'create_meeting', {
    pageId,
    jdArea: area,
    title: 'Translation sync',
    slug: `meeting-2026-12-01-sync-${pageId.slice(0, 8)}`,
    entityPageId: null,
    startsAt: '2026-12-01T14:00:00.000Z',
    endsAt: '2026-12-01T15:00:00.000Z',
    timeZone: 'America/New_York',
    attendeePersonIds: [idOf(actor)],
    guestEmails: [],
    calendarSourceId: null,
  });
  expect([made.ok, made.ok && made.id]).toEqual([true, pageId]);
  return pageId;
}

async function seedFiles(db: Database, uuid: string, hostEmail: string): Promise<string[]> {
  const ids = [randomUUID(), randomUUID()];
  await db.insert(meetingRecordings).values(
    ids.map((id, index) => ({
      id,
      zoomMeetingUuid: uuid,
      zoomFileId: `${uuid}-file-${index}`,
      fileKind: index === 0 ? 'video' : 'audio',
      contentType: index === 0 ? 'video/mp4' : 'audio/mp4',
      bytes: 10,
      state: 'pending',
      hostEmail,
      recordedFrom: new Date('2026-11-20T15:00:00.000Z'),
      recordedTo: new Date('2026-11-20T16:00:00.000Z'),
    })),
  );
  return ids;
}

async function joined(db: Database, uuid: string) {
  const rows = await db
    .select()
    .from(meetingRecordings)
    .where(eq(meetingRecordings.zoomMeetingUuid, uuid))
    .orderBy(asc(meetingRecordings.zoomFileId));
  return rows.map((row) => [row.meetingPageId, row.attachedBy]);
}

async function provesSourceAuthority(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const eve = await personWith(db, 'eve', [{ role: 'editor', area: '20-29' }]);
  const olu = await personWith(db, 'olu', [{ role: 'admin', area: null }]);
  const evesMeeting = await meetingIn(db, eve, '20-29');
  const [anasFile] = await seedFiles(db, 'uuid-ana', emailOf(rig.ana));
  const started: Started[] = [];
  const crossArea = { recordingId: anasFile, meetingPageId: evesMeeting };
  expect(await run(depsOf(db, started), eve, 'attach_recording', crossArea)).toEqual({
    ok: false,
    reason: 'not_permitted',
  });
  const anasMeeting = await meetingIn(db, rig.ana, AREA);
  const [bensFile] = await seedFiles(db, 'uuid-ben', emailOf(rig.ben).toUpperCase());
  const notHost = { recordingId: bensFile, meetingPageId: anasMeeting };
  expect(await run(depsOf(db, started), rig.ana, 'attach_recording', notHost)).toEqual({
    ok: false,
    reason: 'not_permitted',
  });
  expect(await joined(db, 'uuid-ana')).toEqual([
    [null, null],
    [null, null],
  ]);
  expect(started).toEqual([]);
  expect((await run(depsOf(db, started), rig.ben, 'attach_recording', notHost)).ok).toBe(true);
  expect(await joined(db, 'uuid-ben')).toEqual([
    [anasMeeting, rig.ben.identity],
    [anasMeeting, rig.ben.identity],
  ]);
  const [vicsFile] = await seedFiles(db, 'uuid-vic', emailOf(rig.vic));
  const byAdmin = { recordingId: vicsFile, meetingPageId: anasMeeting };
  expect((await run(depsOf(db, started), olu, 'attach_recording', byAdmin)).ok).toBe(true);
  expect(await joined(db, 'uuid-vic')).toEqual([
    [anasMeeting, olu.identity],
    [anasMeeting, olu.identity],
  ]);
  expect(started.map((entry) => entry.zoomMeetingUuid)).toEqual(['uuid-ben', 'uuid-vic']);
}

type Holder = { readonly pid: number; readonly release: () => void; readonly done: Promise<void> };

async function holding(db: Database, key: string): Promise<Holder> {
  let release = (): void => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let locked = (pid: number): void => void pid;
  const taken = new Promise<number>((resolve) => {
    locked = resolve;
  });
  const done = db.transaction(async (tx) => {
    await tx.execute(advisoryLock(key));
    const [row] = await tx.execute(sql`SELECT pg_backend_pid() AS pid`);
    locked(Number(row?.['pid']));
    await released;
  });
  return { pid: await taken, release, done };
}

async function blockedBy(db: Database, pid: number, wanted: number): Promise<void> {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    const [row] = await db.execute(
      sql`SELECT count(*) AS n FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`,
    );
    if (Number(row?.['n']) >= wanted) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new TypeError('the attaches never queued on the Zoom recording lock');
}

async function provesOneWinner(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const olu = await personWith(db, 'olu', [{ role: 'admin', area: null }]);
  const first = await meetingIn(db, rig.ana, AREA);
  const second = await meetingIn(db, rig.ana, AREA);
  const [file] = await seedFiles(db, 'uuid-race', emailOf(rig.vic));
  const started: Started[] = [];
  const holder = await holding(db, zoomRecordingKey('uuid-race'));
  const deps = depsOf(db, started);
  const one = run(deps, olu, 'attach_recording', { recordingId: file, meetingPageId: first });
  const two = run(deps, olu, 'attach_recording', { recordingId: file, meetingPageId: second });
  try {
    await blockedBy(db, holder.pid, 2);
  } finally {
    holder.release();
    await holder.done;
  }
  const outcomes = await Promise.all([one, two]);
  const won = outcomes.filter((outcome) => outcome.ok);
  expect(won).toHaveLength(1);
  expect(outcomes.filter((outcome) => !outcome.ok)).toEqual([
    { ok: false, reason: 'invalid_value' },
  ]);
  const winner = must((await joined(db, 'uuid-race'))[0]?.[0]);
  expect(await joined(db, 'uuid-race')).toEqual([
    [winner, olu.identity],
    [winner, olu.identity],
  ]);
  expect(started.map((entry) => entry.meetingPageId)).toEqual([winner]);
}

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('the value exists');
  return value;
}

async function provesSiblingFileStays(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const first = await meetingIn(db, rig.ana, AREA);
  const second = await meetingIn(db, rig.ana, AREA);
  const [fileA, fileB] = await seedFiles(db, 'uuid-split', emailOf(rig.ben));
  const started: Started[] = [];
  const attachA = { recordingId: fileA, meetingPageId: first };
  expect((await run(depsOf(db, started), rig.ben, 'attach_recording', attachA)).ok).toBe(true);
  const attachB = { recordingId: fileB, meetingPageId: second };
  expect(await run(depsOf(db, started), rig.ben, 'attach_recording', attachB)).toEqual({
    ok: false,
    reason: 'invalid_value',
  });
  expect(await joined(db, 'uuid-split')).toEqual([
    [first, rig.ben.identity],
    [first, rig.ben.identity],
  ]);
  expect(started.map((entry) => entry.meetingPageId)).toEqual([first]);
  expect((await run(depsOf(db, started), rig.ben, 'attach_recording', attachA)).ok).toBe(true);
  expect(started.map((entry) => entry.meetingPageId)).toEqual([first, first]);
}

describe.skipIf(!testServer)(
  'attach_recording decides by the recording source, per Zoom meeting',
  () => {
    it('attach_recording needs the Zoom host or an org admin: an editor of another area cannot attach an unmatched recording to their own meeting', () =>
      withAppDatabase(provesSourceAuthority));
    it('two attach_recording requests for one Zoom meeting to two meetings: one wins, the other is refused and starts no run', () =>
      withAppDatabase(provesOneWinner));
    it('a second file of one Zoom meeting cannot be attached to another meeting, and a repeat for the same meeting stays ok', () =>
      withAppDatabase(provesSiblingFileStays));
  },
);
