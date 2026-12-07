import { asc, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { GoogleCalendarEvent } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { calendarEventAttendees, calendarEvents, meetings } from '@uw/db/schema';
import { testServer, withAppDatabase } from '../../testing/postgres.ts';
import {
  ORIGIN,
  emailOf,
  joinDeps,
  rigOf,
  seedSource,
  type Rig,
} from '../../testing/meetings-rig.ts';
import { memoryCalendar, type MemoryCalendar } from '../testing/memory-calendar.ts';
import { sourceById } from './events.ts';
import { fullCalendarResync, syncSource, type CalendarSyncDeps } from './sync.ts';

const CALENDAR = 'team@group.calendar.google.com';
const LATER = new Date('2026-11-20T13:00:00.000Z');

function zoomEvent(rig: Rig, id: string, zoom: string): GoogleCalendarEvent {
  return {
    id,
    status: 'confirmed',
    summary: `Meeting ${id}`,
    location: `https://us02web.zoom.us/j/${zoom}`,
    attendees: [{ email: emailOf(rig.ana) }, { email: 'guest@example.org' }],
    start: { dateTime: '2026-11-20T15:00:00Z' },
    end: { dateTime: '2026-11-20T16:00:00Z' },
  };
}

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('the row exists');
  return value;
}

type World = { readonly subject: MemoryCalendar; readonly sourceId: string };

function depsOf(db: Database, world: World, at?: Date): CalendarSyncDeps {
  return { ...joinDeps(db, at), calendar: world.subject.calendar, appOrigin: ORIGIN };
}

async function synced(db: Database, world: World, pages: number, at?: Date) {
  return syncSource(depsOf(db, world, at), must(await sourceById(db, world.sourceId)), pages);
}

async function worldOf(db: Database, pageSize: number): Promise<World> {
  const rig = await rigOf(db);
  const events = [
    zoomEvent(rig, 'evt-a', '81234567801'),
    zoomEvent(rig, 'evt-b', '81234567802'),
    zoomEvent(rig, 'evt-c', '81234567803'),
  ];
  const subject = memoryCalendar({ pageSize, calendars: [{ calendarId: CALENDAR, events }] });
  const sourceId = await seedSource(db, { watcher: rig.ana, calendarId: CALENDAR });
  const world = { subject, sourceId };
  expect(await synced(db, world, 5)).toBe('ok');
  return world;
}

async function factsOf(db: Database, sourceId: string) {
  const rows = await db
    .select()
    .from(calendarEvents)
    .where(eq(calendarEvents.sourceId, sourceId))
    .orderBy(asc(calendarEvents.eventId));
  const facts = [];
  for (const row of rows) {
    const attendees = await db
      .select()
      .from(calendarEventAttendees)
      .where(eq(calendarEventAttendees.eventRowId, row.id));
    const [meeting] = await db
      .select()
      .from(meetings)
      .where(eq(meetings.calendarEventRowId, row.id));
    facts.push({
      eventId: row.eventId,
      status: row.status,
      summary: row.summary,
      zoom: row.zoomMeetingId,
      attendees: attendees.length,
      meetingZoom: meeting?.zoomMeetingId ?? null,
    });
  }
  return facts;
}

function live(id: string, zoom: string) {
  return { eventId: id, status: 'confirmed', summary: `Meeting ${id}`, zoom, attendees: 2 };
}

const withdrawnB = {
  eventId: 'evt-b',
  status: 'cancelled',
  summary: '',
  zoom: null,
  attendees: 0,
  meetingZoom: null,
};

const expected = [
  { ...live('evt-a', '81234567801'), meetingZoom: '81234567801' },
  withdrawnB,
  { ...live('evt-c', '81234567803'), meetingZoom: '81234567803' },
];

async function provesExpiredReconciles(db: Database): Promise<void> {
  const world = await worldOf(db, 5);
  world.subject.purge(CALENDAR, 'evt-b');
  world.subject.expireSyncTokens();
  expect(await synced(db, world, 5, LATER)).toBe('ok');
  expect(await factsOf(db, world.sourceId)).toEqual(expected);
  const source = must(await sourceById(db, world.sourceId));
  expect([source.fullScanStartedAt, source.pageToken, source.walkGeneration]).toEqual([
    null,
    null,
    null,
  ]);
}

async function provesPartialWaits(db: Database): Promise<void> {
  const world = await worldOf(db, 1);
  const before = await factsOf(db, world.sourceId);
  world.subject.purge(CALENDAR, 'evt-b');
  world.subject.expireSyncTokens();
  expect(await synced(db, world, 1, LATER)).toBe('incomplete');
  expect(await factsOf(db, world.sourceId)).toEqual(before);
  const partial = must(await sourceById(db, world.sourceId));
  expect([partial.fullScanStartedAt, partial.pageToken]).toEqual([LATER, 'page-1']);
  expect(await synced(db, world, 1, LATER)).toBe('ok');
  expect(await factsOf(db, world.sourceId)).toEqual(expected);
}

async function provesNightlyReconciles(db: Database): Promise<void> {
  const world = await worldOf(db, 2);
  world.subject.purge(CALENDAR, 'evt-b');
  expect(await fullCalendarResync(depsOf(db, world, LATER))).toEqual({ ok: 1 });
  expect(await factsOf(db, world.sourceId)).toEqual(expected);
}

describe.skipIf(!testServer)('F5 a full scan reconciles what the complete list lacks', () => {
  it('a full scan after a 410 withdraws events missing from the complete list', () =>
    withAppDatabase(provesExpiredReconciles));
  it('a partial full scan withdraws nothing until it completes', () =>
    withAppDatabase(provesPartialWaits));
  it('the nightly full resync reconciles the same way', () =>
    withAppDatabase(provesNightlyReconciles));
});
