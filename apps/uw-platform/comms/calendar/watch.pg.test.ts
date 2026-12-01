import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Database } from '@uw/db/client';
import { calendarEvents, calendarSources, meetings } from '@uw/db/schema';
import { testServer, withAppDatabase } from '../../testing/postgres.ts';
import { AREA, NOW, ORIGIN, joinDeps, rigOf, seedSource } from '../../testing/meetings-rig.ts';
import { memoryCalendar } from '../testing/memory-calendar.ts';
import type { CalendarApi } from './client.ts';
import { sourceById } from './events.ts';
import { syncDirtyCalendars } from './sync.ts';
import { renewCalendarWatches, unwatchCalendar, watchCalendar, type WatchDeps } from './watch.ts';

const CALENDAR = 'team@group.calendar.google.com';
const PUSH = 'https://ingest.example.org/webhooks/google_calendar';
const event = {
  id: 'evt-a',
  status: 'confirmed',
  start: { dateTime: '2026-11-20T15:00:00Z' },
  end: { dateTime: '2026-11-20T16:00:00Z' },
} as const;

function calendarOf() {
  return memoryCalendar({ pageSize: 5, calendars: [{ calendarId: CALENDAR, events: [event] }] });
}

function deps(
  db: Database,
  calendar: CalendarApi | null,
  token: string | null = 'token-1',
): WatchDeps {
  return {
    db,
    calendar,
    watchToken: token,
    pushAddress: PUSH,
    now: () => NOW,
    newId: () => randomUUID(),
  };
}

function watchCommand(label = 'Team calendar') {
  return {
    command: 'watch_calendar',
    requestId: randomUUID(),
    googleCalendarId: CALENDAR,
    jdArea: AREA,
    entityPageId: null,
    label,
  } as const;
}

async function sourceRow(db: Database, id: string) {
  const row = await sourceById(db, id);
  if (row === null) throw new Error('the source exists');
  return row;
}

async function provesAdminWatches(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const calendar = calendarOf().calendar;
  const refused = await watchCalendar(deps(db, calendar), rig.ana, watchCommand());
  expect(refused).toEqual({ ok: false, reason: 'not_permitted' });
  const watched = await watchCalendar(deps(db, calendar), rig.ada, watchCommand());
  if (!watched.ok) throw new Error(watched.reason);
  expect(watched.push).toBe('watching');
  const row = await sourceRow(db, watched.sourceId);
  expect(row.watchedBy).toBe(rig.ada.identity);
  expect(row.watchResourceId).toBe(`resource-${encodeURIComponent(CALENDAR)}`);
  expect(row.watchExpiresAt).toEqual(new Date('2026-11-27T12:00:00.000Z'));
  expect(row.dirtySince).toEqual(NOW);
  const tally = await syncDirtyCalendars({ ...joinDeps(db), calendar, appOrigin: ORIGIN });
  expect(tally).toEqual({ ok: 1 });
}

async function provesTakeOver(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const sourceId = await seedSource(db, { watcher: rig.vic, calendarId: CALENDAR });
  await db
    .update(calendarSources)
    .set({ pausedReason: 'watch_paused' })
    .where(eq(calendarSources.id, sourceId));
  const noToken = deps(db, calendarOf().calendar, null);
  expect(await watchCalendar(noToken, rig.ada, watchCommand())).toEqual({
    ok: true,
    sourceId,
    push: 'not_wired',
  });
  const row = await sourceRow(db, sourceId);
  expect([row.watchedBy, row.pausedReason]).toEqual([rig.ada.identity, null]);
}

async function provesUnwatch(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const calendar = calendarOf().calendar;
  const watched = await watchCalendar(deps(db, calendar), rig.ada, watchCommand());
  if (!watched.ok) throw new Error(watched.reason);
  await syncDirtyCalendars({ ...joinDeps(db), calendar, appOrigin: ORIGIN });
  const [meeting] = await db.select().from(meetings);
  expect(meeting?.calendarEventRowId).not.toBeNull();
  const command = {
    command: 'unwatch_calendar',
    requestId: randomUUID(),
    sourceId: watched.sourceId,
  } as const;
  expect(await unwatchCalendar(deps(db, calendar), rig.ana, command)).toEqual({
    ok: false,
    reason: 'not_permitted',
  });
  expect((await unwatchCalendar(deps(db, calendar), rig.ada, command)).ok).toBe(true);
  expect(await sourceById(db, watched.sourceId)).toBeNull();
  expect(await db.select().from(calendarEvents)).toEqual([]);
  const [kept] = await db.select().from(meetings);
  expect([kept?.pageId, kept?.calendarEventRowId]).toEqual([meeting?.pageId, null]);
}

const OTHER = 'other@group.calendar.google.com';

async function provesRenewal(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const calendar = memoryCalendar({
    pageSize: 5,
    calendars: [
      { calendarId: CALENDAR, events: [] },
      { calendarId: OTHER, events: [] },
    ],
  }).calendar;
  const kept = await seedSource(db, { watcher: rig.ana, calendarId: CALENDAR });
  const lost = await seedSource(db, { watcher: rig.vic, calendarId: OTHER });
  expect(await renewCalendarWatches(deps(db, null))).toBe('not_wired');
  expect(await renewCalendarWatches(deps(db, calendar))).toEqual({
    renewed: 1,
    paused: 1,
    failed: 0,
  });
  expect((await sourceRow(db, kept)).watchChannelId).not.toBeNull();
  expect((await sourceRow(db, lost)).pausedReason).toBe('watch_paused');
}

describe.skipIf(!testServer)('#254 watching a calendar', () => {
  it('watch_calendar needs area admin, opens a push channel and marks the calendar for sync', () =>
    withAppDatabase(provesAdminWatches));
  it('watches without a push channel when the token is missing, and takes over a paused source', () =>
    withAppDatabase(provesTakeOver));
  it('unwatch_calendar stops the channel and forgets the mirrored events, keeping meetings', () =>
    withAppDatabase(provesUnwatch));
  it('renewal pauses a watcher who lost write and renews the rest', () =>
    withAppDatabase(provesRenewal));
});
