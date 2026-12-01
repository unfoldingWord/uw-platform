import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ingestEnvelopeSchema, type IngestEnvelope } from '@uw/contracts';
import { createLogger } from '@uw/core/log';
import { ingestPrincipal } from '@uw/core/principal';
import type { Database } from '@uw/db/client';
import { meetingCreates, meetings } from '@uw/db/schema';
import { testServer, withAppDatabase } from '../../testing/postgres.ts';
import { AREA, NOW, ORIGIN, joinDeps, rigOf } from '../../testing/meetings-rig.ts';
import { refusal } from '../outbound/bounded.ts';
import { memoryCalendar, type MemoryCalendar } from '../testing/memory-calendar.ts';
import type { CalendarApi } from './client.ts';
import { sourceById } from './events.ts';
import { calendarIngestHandler } from './inbound.ts';
import { syncDirtyCalendars } from './sync.ts';
import { renewCalendarWatches, unwatchCalendar, watchCalendar, type WatchDeps } from './watch.ts';

const CALENDAR = 'team@group.calendar.google.com';
const RESOURCE = `resource-${encodeURIComponent(CALENDAR)}`;
const PUSH = 'https://ingest.example.org/webhooks/google_calendar';
const LATER = new Date(NOW.getTime() + 6 * 86_400_000);
const logger = createLogger(
  { traceId: randomUUID(), commit: 'test', route: 'queue ingest', principal: null },
  () => undefined,
);

function deps(db: Database, calendar: CalendarApi, at: Date = NOW): WatchDeps {
  return {
    db,
    calendar,
    watchToken: 'token-1',
    pushAddress: PUSH,
    now: () => at,
    newId: () => randomUUID(),
  };
}

function push(channelId: string, resourceId: string = RESOURCE): IngestEnvelope {
  return ingestEnvelopeSchema.parse({
    envelopeVersion: 1,
    traceId: randomUUID(),
    source: 'google_calendar',
    deliveryId: `gcal:${channelId}:${randomUUID()}`,
    event: 'exists',
    receivedAt: NOW.toISOString(),
    principal: ingestPrincipal(),
    payload: { channelId, resourceId, resourceState: 'exists', messageNumber: '7' },
    payloadTruncated: false,
  });
}

async function sourceRow(db: Database, id: string) {
  const row = await sourceById(db, id);
  if (row === null) throw new Error('the source exists');
  return row;
}

async function accepted(db: Database, sourceId: string, channelId: string): Promise<boolean> {
  const before = (await sourceRow(db, sourceId)).dirtyGeneration;
  await calendarIngestHandler({ db, now: () => NOW })(push(channelId), logger);
  return (await sourceRow(db, sourceId)).dirtyGeneration > before;
}

async function watched(db: Database, memory: MemoryCalendar) {
  const rig = await rigOf(db);
  const result = await watchCalendar(deps(db, memory.calendar), rig.ada, {
    command: 'watch_calendar',
    requestId: randomUUID(),
    googleCalendarId: CALENDAR,
    jdArea: AREA,
    entityPageId: null,
    label: 'Team calendar',
  });
  if (!result.ok || result.push !== 'watching') throw new Error('the calendar is watched');
  const row = await sourceRow(db, result.sourceId);
  if (row.watchChannelId === null) throw new Error('a channel is stored');
  return { sourceId: result.sourceId, channelId: row.watchChannelId, row };
}

const event = {
  id: 'evt-a',
  status: 'confirmed',
  start: { dateTime: '2026-11-20T15:00:00Z' },
  end: { dateTime: '2026-11-20T16:00:00Z' },
} as const;

function calendarOf(events: readonly (typeof event)[] = []): MemoryCalendar {
  return memoryCalendar({ pageSize: 5, calendars: [{ calendarId: CALENDAR, events }] });
}

async function provesFailedRenewalKeepsChannel(db: Database): Promise<void> {
  const memory = calendarOf();
  const first = await watched(db, memory);
  let refuseWatch = true;
  const calendar: CalendarApi = {
    ...memory.calendar,
    watch: async (id, watch) => {
      if (!refuseWatch) return memory.calendar.watch(id, watch);
      refuseWatch = false;
      return refusal('unreachable');
    },
  };
  const later = deps(db, calendar, LATER);
  expect(await renewCalendarWatches(later)).toEqual({ renewed: 0, paused: 0, failed: 1 });
  const kept = await sourceRow(db, first.sourceId);
  expect([kept.watchChannelId, kept.watchExpiresAt]).toEqual([
    first.channelId,
    first.row.watchExpiresAt,
  ]);
  expect(memory.channels()).toEqual([first.channelId]);
  expect(await accepted(db, first.sourceId, first.channelId)).toBe(true);
  expect(await renewCalendarWatches(later)).toEqual({ renewed: 1, paused: 0, failed: 0 });
  const renewed = await sourceRow(db, first.sourceId);
  expect(renewed.watchChannelId).not.toBe(first.channelId);
  expect([renewed.previousWatchChannelId, renewed.previousWatchResourceId]).toEqual([null, null]);
  expect(memory.channels()).toEqual([renewed.watchChannelId]);
}

async function provesOverlapAccepted(db: Database): Promise<void> {
  const memory = calendarOf();
  const first = await watched(db, memory);
  const seen: { persisted: boolean; accepted: boolean }[] = [];
  const calendar: CalendarApi = {
    ...memory.calendar,
    stop: async (channel) => {
      const row = await sourceRow(db, first.sourceId);
      seen.push({
        persisted: row.watchChannelId !== channel.channelId,
        accepted: await accepted(db, first.sourceId, channel.channelId),
      });
      return memory.calendar.stop(channel);
    },
  };
  expect(await renewCalendarWatches(deps(db, calendar, LATER))).toMatchObject({ renewed: 1 });
  expect(seen).toEqual([{ persisted: true, accepted: true }]);
  const renewed = await sourceRow(db, first.sourceId);
  expect(await accepted(db, first.sourceId, renewed.watchChannelId ?? '')).toBe(true);
  expect(await accepted(db, first.sourceId, first.channelId)).toBe(false);
}

async function provesRefusedStopKeepsPrevious(db: Database): Promise<void> {
  const memory = calendarOf();
  const first = await watched(db, memory);
  const calendar: CalendarApi = { ...memory.calendar, stop: async () => refusal('unreachable') };
  expect(await renewCalendarWatches(deps(db, calendar, LATER))).toMatchObject({ renewed: 1 });
  const renewed = await sourceRow(db, first.sourceId);
  expect([renewed.previousWatchChannelId, renewed.previousWatchResourceId]).toEqual([
    first.channelId,
    RESOURCE,
  ]);
  expect(await accepted(db, first.sourceId, first.channelId)).toBe(true);
  expect(await accepted(db, first.sourceId, renewed.watchChannelId ?? '')).toBe(true);
}

async function provesRacingRotations(db: Database): Promise<void> {
  const memory = calendarOf();
  const first = await watched(db, memory);
  let nested = true;
  const calendar: CalendarApi = {
    ...memory.calendar,
    watch: async (id, watch) => {
      if (nested) {
        nested = false;
        await renewCalendarWatches(deps(db, memory.calendar, LATER));
      }
      return memory.calendar.watch(id, watch);
    },
  };
  await renewCalendarWatches(deps(db, calendar, LATER));
  const row = await sourceRow(db, first.sourceId);
  expect(row.watchChannelId).not.toBe(first.channelId);
  expect(memory.channels()).toEqual([row.watchChannelId]);
}

async function provesUnwatchStopsBoth(db: Database): Promise<void> {
  const memory = calendarOf([event]);
  const first = await watched(db, memory);
  await syncDirtyCalendars({ ...joinDeps(db), calendar: memory.calendar, appOrigin: ORIGIN });
  const [meeting] = await db.select().from(meetings);
  if (meeting === undefined) throw new Error('the event made a meeting');
  await db.insert(meetingCreates).values({
    pageId: meeting.pageId,
    requestDigest: 'a'.repeat(64),
    calendarSourceId: first.sourceId,
  });
  const refusing: CalendarApi = { ...memory.calendar, stop: async () => refusal('unreachable') };
  await renewCalendarWatches(deps(db, refusing, LATER));
  expect(memory.channels()).toHaveLength(2);
  const rig = await rigOf(db);
  const command = {
    command: 'unwatch_calendar',
    requestId: randomUUID(),
    sourceId: first.sourceId,
  } as const;
  expect((await unwatchCalendar(deps(db, memory.calendar), rig.ada, command)).ok).toBe(true);
  expect(memory.channels()).toEqual([]);
  const [create] = await db.select().from(meetingCreates);
  expect(create?.calendarSourceId).toBeNull();
}

describe.skipIf(!testServer)('#254 renewing a calendar watch', () => {
  it('a failed renewal keeps the old channel stored, live and accepted, and the next run renews it', () =>
    withAppDatabase(provesFailedRenewalKeepsChannel));
  it('renewal saves the new channel before stopping the old one, and both are accepted during the overlap', () =>
    withAppDatabase(provesOverlapAccepted));
  it('a refused stop keeps the previous channel stored and its pushes accepted', () =>
    withAppDatabase(provesRefusedStopKeepsPrevious));
  it('two rotations racing leave one live channel and no orphan', () =>
    withAppDatabase(provesRacingRotations));
  it('unwatch stops the current and the previous channel and clears meeting_creates pointers', () =>
    withAppDatabase(provesUnwatchStopsBoth));
});
