import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { ingestEnvelopeSchema, type IngestEnvelope } from '@uw/contracts';
import { createLogger } from '@uw/core/log';
import { ingestPrincipal } from '@uw/core/principal';
import type { Database } from '@uw/db/client';
import { calendarEvents, calendarSources } from '@uw/db/schema';
import { testServer, withAppDatabase } from '../../testing/postgres.ts';
import { NOW, ORIGIN, joinDeps, rigOf, seedSource } from '../../testing/meetings-rig.ts';
import { memoryCalendar } from '../testing/memory-calendar.ts';
import { calendarIngestHandler } from './inbound.ts';
import { syncDirtyCalendars } from './sync.ts';

const CALENDAR = 'team@group.calendar.google.com';
const logger = createLogger(
  { traceId: randomUUID(), commit: 'test', route: 'queue ingest', principal: null },
  () => undefined,
);

function push(
  channelId: string,
  resourceState: string,
  messageNumber: string,
  resourceId = 'resource-1',
): IngestEnvelope {
  return ingestEnvelopeSchema.parse({
    envelopeVersion: 1,
    traceId: randomUUID(),
    source: 'google_calendar',
    deliveryId: `gcal:${channelId}:${messageNumber}`,
    event: resourceState,
    receivedAt: NOW.toISOString(),
    principal: ingestPrincipal(),
    payload: { channelId, resourceId, resourceState, messageNumber },
    payloadTruncated: false,
  });
}

async function sourceRow(db: Database, id: string) {
  const [row] = await db.select().from(calendarSources).where(eq(calendarSources.id, id));
  return row;
}

const event = {
  id: 'evt-a',
  status: 'confirmed',
  start: { dateTime: '2026-11-20T15:00:00Z' },
  end: { dateTime: '2026-11-20T16:00:00Z' },
} as const;

async function watched(db: Database): Promise<string> {
  const rig = await rigOf(db);
  const sourceId = await seedSource(db, {
    watcher: rig.ana,
    calendarId: CALENDAR,
    channelId: 'channel-1',
  });
  await db
    .update(calendarSources)
    .set({ watchResourceId: 'resource-1' })
    .where(eq(calendarSources.id, sourceId));
  return sourceId;
}

async function eventIds(db: Database, sourceId: string): Promise<string[]> {
  const rows = await db.select().from(calendarEvents).where(eq(calendarEvents.sourceId, sourceId));
  return rows.map((row) => row.eventId);
}

async function provesPushThenMinute(db: Database): Promise<void> {
  const sourceId = await watched(db);
  const handler = calendarIngestHandler({ db, now: () => NOW });
  expect(await handler(push('channel-1', 'sync', '1'), logger)).toBe('handled');
  expect((await sourceRow(db, sourceId))?.dirtySince).toBeNull();
  expect(await handler(push('channel-1', 'exists', '2'), logger)).toBe('handled');
  expect((await sourceRow(db, sourceId))?.dirtySince).toEqual(NOW);
  const calendar = memoryCalendar({
    pageSize: 5,
    calendars: [{ calendarId: CALENDAR, events: [event] }],
  }).calendar;
  const tally = await syncDirtyCalendars({ ...joinDeps(db), calendar, appOrigin: ORIGIN });
  expect(tally).toEqual({ ok: 1 });
  expect((await sourceRow(db, sourceId))?.dirtySince).toBeNull();
  expect(await eventIds(db, sourceId)).toEqual(['evt-a']);
}

async function provesStrangersIgnored(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const sourceId = await seedSource(db, {
    watcher: rig.ana,
    calendarId: CALENDAR,
    channelId: 'channel-1',
  });
  const handler = calendarIngestHandler({ db, now: () => NOW });
  expect(await handler(push('channel-9', 'exists', '3'), logger)).toBe('handled');
  expect(await handler(push('channel-1', 'exists', '4'), logger)).toBe('handled');
  expect((await sourceRow(db, sourceId))?.dirtySince).toBeNull();
  const bad = { ...push('channel-1', 'exists', '5'), payload: { channelId: 'x' } };
  expect(await handler(bad, logger)).toBe('malformed');
}

async function provesPreviousChannel(db: Database): Promise<void> {
  const sourceId = await watched(db);
  await db
    .update(calendarSources)
    .set({
      watchChannelId: 'channel-2',
      watchResourceId: 'resource-2',
      previousWatchChannelId: 'channel-1',
      previousWatchResourceId: 'resource-1',
    })
    .where(eq(calendarSources.id, sourceId));
  const handler = calendarIngestHandler({ db, now: () => NOW });
  expect(await handler(push('channel-1', 'exists', '6', 'resource-2'), logger)).toBe('handled');
  expect((await sourceRow(db, sourceId))?.dirtySince).toBeNull();
  expect(await handler(push('channel-1', 'exists', '7'), logger)).toBe('handled');
  expect((await sourceRow(db, sourceId))?.dirtyGeneration).toBe(1);
  expect(await handler(push('channel-2', 'exists', '8', 'resource-2'), logger)).toBe('handled');
  expect((await sourceRow(db, sourceId))?.dirtyGeneration).toBe(2);
}

describe.skipIf(!testServer)('#254 calendar pushes', () => {
  it('a push sets dirty_since and the minute step syncs it', () =>
    withAppDatabase(provesPushThenMinute));
  it('a push for an unknown channel or resource changes nothing, and a bad payload is malformed', () =>
    withAppDatabase(provesStrangersIgnored));
  it('a push on the previous channel with its resource marks the calendar, a mismatched resource does not', () =>
    withAppDatabase(provesPreviousChannel));
});
