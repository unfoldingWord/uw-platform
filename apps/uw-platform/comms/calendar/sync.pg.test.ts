import { asc, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { GoogleCalendarEvent } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import {
  calendarEventAttendees,
  calendarEvents,
  calendarSources,
  meetings,
  pageLinks,
} from '@uw/db/schema';
import { testServer, withAppDatabase } from '../../testing/postgres.ts';
import {
  AREA,
  NOW,
  ORIGIN,
  emailOf,
  idOf,
  joinDeps,
  rigOf,
  seedEntity,
  seedSource,
} from '../../testing/meetings-rig.ts';
import { setSeriesEntity } from '../meetings/store.ts';
import { memoryCalendar } from '../testing/memory-calendar.ts';
import type { CalendarApi } from './client.ts';
import { sourceById, type CalendarEventRow } from './events.ts';
import { MINUTE_PAGES, syncSource, type CalendarSyncDeps } from './sync.ts';

const CALENDAR = 'team@group.calendar.google.com';

function timed(id: string, fields: Partial<GoogleCalendarEvent> = {}): GoogleCalendarEvent {
  return {
    id,
    status: 'confirmed',
    summary: `Meeting ${id}`,
    start: { dateTime: '2026-11-20T15:00:00Z', timeZone: 'Africa/Nairobi' },
    end: { dateTime: '2026-11-20T16:00:00Z' },
    ...fields,
  };
}

function deps(db: Database, calendar: CalendarApi | null): CalendarSyncDeps {
  return { ...joinDeps(db), calendar, appOrigin: ORIGIN };
}

function calendarOf(events: readonly GoogleCalendarEvent[]) {
  return memoryCalendar({ pageSize: 2, calendars: [{ calendarId: CALENDAR, events }] });
}

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('the row exists');
  return value;
}

async function stored(db: Database, sourceId: string): Promise<CalendarEventRow[]> {
  return db
    .select()
    .from(calendarEvents)
    .where(eq(calendarEvents.sourceId, sourceId))
    .orderBy(asc(calendarEvents.eventId));
}

async function eventIds(db: Database, sourceId: string): Promise<string[]> {
  return (await stored(db, sourceId)).map((row) => row.eventId);
}

async function source(db: Database, sourceId: string) {
  return must(await sourceById(db, sourceId));
}

async function entityOf(db: Database, eventRowId: string) {
  const [meeting] = await db
    .select()
    .from(meetings)
    .where(eq(meetings.calendarEventRowId, eventRowId));
  const found = must(meeting);
  const links = await db.select().from(pageLinks).where(eq(pageLinks.fromPage, found.pageId));
  const entity = links.find((link) => link.rel === 'meeting.entity')?.toPage ?? null;
  return { join: found.entityJoin, entity, meeting: found };
}

async function attendeeFacts(db: Database, eventRowId: string) {
  const rows = await db
    .select()
    .from(calendarEventAttendees)
    .where(eq(calendarEventAttendees.eventRowId, eventRowId))
    .orderBy(asc(calendarEventAttendees.email));
  return rows.map((row) => [row.personId, row.response]);
}

const later = {
  summary: 'Added later',
  description: null,
  startsAt: new Date('2026-11-21T09:00:00.000Z'),
  endsAt: new Date('2026-11-21T10:00:00.000Z'),
  timeZone: 'UTC',
  attendees: [],
};

async function provesMirrorById(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const guests = [
    { email: emailOf(rig.ana).toUpperCase(), responseStatus: 'accepted' },
    { email: 'guest@example.org', responseStatus: 'needsAction' },
  ];
  const subject = calendarOf([
    timed('evt-a', { attendees: guests, organizer: { email: emailOf(rig.ben) } }),
    timed('evt-b', { visibility: 'private', summary: 'Private' }),
    timed('evt-c'),
  ]);
  const sourceId = await seedSource(db, { watcher: rig.ana, calendarId: CALENDAR });
  expect(await syncSource(deps(db, subject.calendar), await source(db, sourceId), 5)).toBe('ok');
  expect(await eventIds(db, sourceId)).toEqual(['evt-a', 'evt-c']);
  const eventA = must((await stored(db, sourceId))[0]);
  expect(await attendeeFacts(db, eventA.id)).toEqual([
    [idOf(rig.ana), 'accepted'],
    [null, 'needs_action'],
  ]);
  const { meeting } = await entityOf(db, eventA.id);
  expect([meeting.organizerPersonId, meeting.timeZone]).toEqual([idOf(rig.ben), 'Africa/Nairobi']);
  const after = await source(db, sourceId);
  expect([after.lastSyncOutcome, after.syncToken === null]).toEqual(['ok', false]);
  await subject.calendar.insert(CALENDAR, later);
  expect(await syncSource(deps(db, subject.calendar), after, MINUTE_PAGES)).toBe('ok');
  expect(await eventIds(db, sourceId)).toEqual(['evt-a', 'evt-c', 'evt-inserted-1']);
  expect((await stored(db, sourceId))[0]?.id).toBe(eventA.id);
}

async function provesExpiredToken(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const subject = calendarOf([timed('evt-a'), timed('evt-c')]);
  const sourceId = await seedSource(db, { watcher: rig.ana, calendarId: CALENDAR });
  await syncSource(deps(db, subject.calendar), await source(db, sourceId), 5);
  const before = await source(db, sourceId);
  subject.expireSyncTokens();
  expect(await syncSource(deps(db, subject.calendar), before, 5)).toBe('ok');
  const after = await source(db, sourceId);
  expect(after.syncToken).not.toBeNull();
  expect(after.syncToken).not.toBe(before.syncToken);
  expect(await eventIds(db, sourceId)).toEqual(['evt-a', 'evt-c']);
}

async function provesAgendaLink(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const program = await seedEntity(db, 'program', 'Ruth translation');
  const fallback = await seedEntity(db, 'project', 'Default project');
  const subject = calendarOf([
    timed('evt-a', { description: `Agenda: ${ORIGIN}/pages/${program}` }),
  ]);
  const sourceId = await seedSource(db, {
    watcher: rig.ana,
    calendarId: CALENDAR,
    entityPageId: fallback,
  });
  await syncSource(deps(db, subject.calendar), await source(db, sourceId), 5);
  const eventA = must((await stored(db, sourceId))[0]);
  expect(eventA.platformPageIds).toEqual([program]);
  const joined = await entityOf(db, eventA.id);
  expect([joined.join, joined.entity]).toEqual(['agenda_link', program]);
}

const weekly = timed('weekly_1', { recurringEventId: 'weekly' });
const nextWeek = timed('weekly_2', {
  recurringEventId: 'weekly',
  start: { dateTime: '2026-11-27T15:00:00Z' },
  end: { dateTime: '2026-11-27T16:00:00Z' },
});

async function provesSeriesInherits(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const project = await seedEntity(db, 'project', 'Checking');
  const sourceId = await seedSource(db, { watcher: rig.ana, calendarId: CALENDAR });
  await syncSource(deps(db, calendarOf([weekly]).calendar), await source(db, sourceId), 5);
  const first = await entityOf(db, must((await stored(db, sourceId))[0]).id);
  const seriesId = must(first.meeting.seriesId);
  await setSeriesEntity(db, seriesId, { entityPageId: project, by: rig.ana.identity, at: NOW });
  const both = calendarOf([weekly, nextWeek]).calendar;
  await syncSource(deps(db, both), { ...(await source(db, sourceId)), syncToken: null }, 5);
  const next = must((await stored(db, sourceId)).find((row) => row.eventId === 'weekly_2'));
  const inherited = await entityOf(db, next.id);
  expect([inherited.join, inherited.entity]).toEqual(['series', project]);
  expect(inherited.meeting.seriesId).toBe(seriesId);
}

async function provesPausedWatcher(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const subject = calendarOf([timed('evt-a')]);
  const sourceId = await seedSource(db, { watcher: rig.vic, calendarId: CALENDAR });
  const outcome = await syncSource(deps(db, subject.calendar), await source(db, sourceId), 5);
  expect(outcome).toBe('watch_paused');
  const [row] = await db.select().from(calendarSources).where(eq(calendarSources.id, sourceId));
  expect([row?.pausedReason, row?.jdArea]).toEqual(['watch_paused', AREA]);
  expect(await stored(db, sourceId)).toEqual([]);
}

async function provesFailuresShown(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const sourceId = await seedSource(db, { watcher: rig.ana, calendarId: CALENDAR });
  expect(await syncSource(deps(db, null), await source(db, sourceId), 5)).toBe('not_wired');
  expect((await source(db, sourceId)).lastSyncOutcome).toBe('not_wired');
  const subject = calendarOf([timed('evt-a')]);
  subject.failNext('unreachable');
  const outcome = await syncSource(deps(db, subject.calendar), await source(db, sourceId), 5);
  expect(outcome).toBe('unreachable');
  expect((await source(db, sourceId)).lastSyncOutcome).toBe('unreachable');
}

describe.skipIf(!testServer)('#254 calendar sync', () => {
  it('CM-11 an incremental sync mirrors events by id and skips private events', () =>
    withAppDatabase(provesMirrorById));
  it('a 410 clears the token and triggers a full sync', () => withAppDatabase(provesExpiredToken));
  it('an agenda link sets the entity', () => withAppDatabase(provesAgendaLink));
  it('a series occurrence inherits its entity', () => withAppDatabase(provesSeriesInherits));
  it('a watcher without write pauses the source', () => withAppDatabase(provesPausedWatcher));
  it('records not_wired when Google is not configured, and a refusal in place', () =>
    withAppDatabase(provesFailuresShown));
});
