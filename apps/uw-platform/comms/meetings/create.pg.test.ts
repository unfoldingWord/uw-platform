import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Principal } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import {
  calendarEvents,
  calendarSources,
  meetingCreates,
  meetings,
  pages,
  people,
} from '@uw/db/schema';
import { testServer, withAppDatabase } from '../../testing/postgres.ts';
import { personWith } from '../../testing/collections.ts';
import type { CalendarApi } from '../calendar/client.ts';
import { sourceById } from '../calendar/events.ts';
import { syncSource } from '../calendar/sync.ts';
import { memoryCalendar, type MemoryCalendar } from '../testing/memory-calendar.ts';
import { meetingCommands, type MeetingCommandDeps } from './commands.ts';
import { meetingEventIdOf } from './joins.ts';
import {
  AREA,
  ORIGIN,
  emailOf,
  idOf,
  joinDeps,
  rigOf,
  seedSource,
} from '../../testing/meetings-rig.ts';

const ALPHA = 'alpha@group.calendar.google.com';
const ZETA = 'zeta@group.calendar.google.com';

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('the row exists');
  return value;
}

function depsOf(db: Database, calendar: CalendarApi | null): MeetingCommandDeps {
  return {
    ...joinDeps(db),
    calendar,
    appOrigin: ORIGIN,
    watchToken: null,
    pushAddress: null,
    artifacts: null,
  };
}

type Fields = Record<string, unknown>;

async function create(deps: MeetingCommandDeps, actor: Principal, fields: Fields) {
  const command = must(meetingCommands.get('create_meeting'));
  return command(deps, actor, { command: 'create_meeting', requestId: randomUUID(), ...fields });
}

async function retry(deps: MeetingCommandDeps, actor: Principal, meetingPageId: string) {
  const command = must(meetingCommands.get('retry_calendar_event'));
  const fields = { command: 'retry_calendar_event', requestId: randomUUID(), meetingPageId };
  return command(deps, actor, fields);
}

function fieldsOf(pageId: string, sourceId: string | null, extra: Fields = {}): Fields {
  return {
    pageId,
    jdArea: AREA,
    title: 'Review of Ruth',
    slug: `meeting-2026-12-01-review-${pageId.slice(0, 8)}`,
    entityPageId: null,
    startsAt: '2026-12-01T14:00:00.000Z',
    endsAt: '2026-12-01T15:00:00.000Z',
    timeZone: 'America/New_York',
    attendeePersonIds: [],
    guestEmails: ['Guest@Example.org'],
    calendarSourceId: sourceId,
    ...extra,
  };
}

function calendarOf(...calendarIds: string[]): MemoryCalendar {
  return memoryCalendar({
    pageSize: 50,
    calendars: calendarIds.map((calendarId) => ({ calendarId, events: [] })),
  });
}

async function googleEvents(subject: MemoryCalendar, calendarId: string) {
  const page = await subject.calendar.changes(calendarId, null, null);
  if (!page.ok) throw new Error(`refused: ${page.reason}`);
  return page.value.items;
}

async function meetingRow(db: Database, pageId: string) {
  return must((await db.select().from(meetings).where(eq(meetings.pageId, pageId)))[0]);
}

function failingEventOnce(calendar: CalendarApi, before: () => Promise<void>): CalendarApi {
  let fired = false;
  return {
    ...calendar,
    event: async (calendarId, eventId) => {
      if (fired) return calendar.event(calendarId, eventId);
      fired = true;
      await before();
      return { ok: false, reason: 'unreachable' };
    },
  };
}

function evictedOnFirstInsert(calendar: CalendarApi): CalendarApi {
  let evicted = false;
  return {
    ...calendar,
    insert: async (calendarId, draft) => {
      if (evicted) return calendar.insert(calendarId, draft);
      evicted = true;
      throw new Error('worker evicted');
    },
  };
}

async function provesLostAnswerReconciled(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const subject = calendarOf(ZETA);
  const sourceId = await seedSource(db, { watcher: rig.ada, calendarId: ZETA });
  const pageId = randomUUID();
  subject.failNext('lost');
  const made = await create(depsOf(db, subject.calendar), rig.ana, fieldsOf(pageId, sourceId));
  expect(made).toEqual({ ok: true, id: pageId, detail: 'created' });
  const events = await googleEvents(subject, ZETA);
  expect(events.map((event) => event.id)).toEqual([meetingEventIdOf(pageId)]);
  expect(await db.select().from(calendarEvents)).toHaveLength(1);
  const meeting = await meetingRow(db, pageId);
  expect([meeting.calendarCreate, meeting.calendarEventRowId !== null]).toEqual(['created', true]);
}

async function provesSyncFirstThenRetry(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const subject = calendarOf(ZETA);
  const sourceId = await seedSource(db, { watcher: rig.ada, calendarId: ZETA });
  const pageId = randomUUID();
  const calendar = failingEventOnce(subject.calendar, async () => undefined);
  subject.failNext('lost');
  const made = await create(depsOf(db, calendar), rig.ana, fieldsOf(pageId, sourceId));
  expect(made).toEqual({ ok: true, id: pageId, detail: 'failed' });
  const source = must(await sourceById(db, sourceId));
  await syncSource({ ...joinDeps(db), calendar: subject.calendar, appOrigin: ORIGIN }, source, 5);
  expect(await db.select().from(meetings)).toHaveLength(1);
  expect(await db.select().from(pages).where(eq(pages.type, 'meeting'))).toHaveLength(1);
  const again = await retry(depsOf(db, subject.calendar), rig.ana, pageId);
  expect(again).toEqual({ ok: true, id: pageId, detail: 'created' });
  expect(await googleEvents(subject, ZETA)).toHaveLength(1);
  expect(await db.select().from(calendarEvents)).toHaveLength(1);
  expect((await meetingRow(db, pageId)).calendarCreate).toBe('created');
}

async function provesRacingRetryKeepsCreated(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const subject = calendarOf(ZETA);
  const sourceId = await seedSource(db, { watcher: rig.ada, calendarId: ZETA });
  const pageId = randomUUID();
  const raced: unknown[] = [];
  const calendar: CalendarApi = failingEventOnce(subject.calendar, async () => {
    raced.push(await retry(depsOf(db, calendar), rig.ben, pageId));
  });
  subject.failNext('lost');
  const made = await create(depsOf(db, calendar), rig.ana, fieldsOf(pageId, sourceId));
  expect(raced).toEqual([{ ok: true, id: pageId, detail: 'created' }]);
  expect(made).toEqual({ ok: true, id: pageId, detail: 'created' });
  const meeting = await meetingRow(db, pageId);
  expect([meeting.calendarCreate, meeting.calendarEventRowId !== null]).toEqual(['created', true]);
  expect(await googleEvents(subject, ZETA)).toHaveLength(1);
}

async function twoCalendars(db: Database, watcher: Principal) {
  const alpha = await seedSource(db, { watcher, calendarId: ALPHA });
  const zeta = await seedSource(db, { watcher, calendarId: ZETA });
  await db.update(calendarSources).set({ label: 'Alpha' }).where(eq(calendarSources.id, alpha));
  await db.update(calendarSources).set({ label: 'Zeta' }).where(eq(calendarSources.id, zeta));
  return { alpha, zeta };
}

async function provesRetryUsesChosenCalendar(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const { zeta } = await twoCalendars(db, rig.ada);
  const pageId = randomUUID();
  const fields = fieldsOf(pageId, zeta, {
    attendeePersonIds: [idOf(rig.ben), idOf(rig.vic), idOf(rig.ben)],
    guestEmails: ['Guest@Example.org', 'GUEST@example.org', 'Other@Example.ORG'],
  });
  expect(await create(depsOf(db, null), rig.ana, fields)).toEqual({
    ok: true,
    id: pageId,
    detail: 'not_wired',
  });
  const persisted = [emailOf(rig.ben), emailOf(rig.vic), 'guest@example.org', 'other@example.org'];
  const [ask] = await db.select().from(meetingCreates).where(eq(meetingCreates.pageId, pageId));
  expect([ask?.calendarSourceId, ask?.attendees]).toEqual([zeta, persisted]);
  await db
    .update(people)
    .set({ status: 'disabled' })
    .where(eq(people.id, idOf(rig.vic)));
  const subject = calendarOf(ALPHA, ZETA);
  const retried = await retry(depsOf(db, subject.calendar), rig.ben, pageId);
  expect(retried).toEqual({ ok: true, id: pageId, detail: 'created' });
  expect(await googleEvents(subject, ALPHA)).toEqual([]);
  const [event] = await googleEvents(subject, ZETA);
  expect(event?.attendees?.map((attendee) => attendee.email)).toEqual(persisted);
}

async function provesInterruptedCreateResumes(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const { zeta } = await twoCalendars(db, rig.ada);
  const subject = calendarOf(ALPHA, ZETA);
  const pageId = randomUUID();
  const command = {
    command: 'create_meeting',
    requestId: randomUUID(),
    ...fieldsOf(pageId, zeta, { attendeePersonIds: [idOf(rig.ben)] }),
  };
  const run = must(meetingCommands.get('create_meeting'));
  const evicting = depsOf(db, evictedOnFirstInsert(subject.calendar));
  await expect(run(evicting, rig.ana, command)).rejects.toThrow('worker evicted');
  expect((await meetingRow(db, pageId)).calendarCreate).toBe('not_asked');
  expect(await db.select().from(meetingCreates)).toHaveLength(1);
  const replayed = await run(depsOf(db, subject.calendar), rig.ana, command);
  expect(replayed).toEqual({ ok: true, id: pageId, detail: 'created' });
  expect(await googleEvents(subject, ALPHA)).toEqual([]);
  const events = await googleEvents(subject, ZETA);
  expect(events.map((event) => event.attendees?.map((attendee) => attendee.email))).toEqual([
    [emailOf(rig.ben), 'guest@example.org'],
  ]);
}

const pageExists = { ok: false, reason: 'page_exists' };

async function provesReplayRule(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const subject = calendarOf(ZETA);
  const sourceId = await seedSource(db, { watcher: rig.ada, calendarId: ZETA });
  const deps = depsOf(db, subject.calendar);
  const pageId = randomUUID();
  const fields = fieldsOf(pageId, sourceId);
  expect(await create(deps, rig.ana, fields)).toEqual({ ok: true, id: pageId, detail: 'created' });
  expect(await create(deps, rig.ana, fields)).toEqual({ ok: true, id: pageId, detail: 'created' });
  expect(await googleEvents(subject, ZETA)).toHaveLength(1);
  expect(await create(deps, rig.ana, { ...fields, title: 'Review of Jonah' })).toEqual(pageExists);
  expect(await create(deps, rig.ana, { ...fields, guestEmails: [] })).toEqual(pageExists);
  expect(await create(deps, rig.ben, fields)).toEqual(pageExists);
  const other = await personWith(db, 'oto', [{ role: 'editor', area: '70-79' }]);
  const elsewhere = { ...fields, jdArea: '70-79', calendarSourceId: null };
  expect(await create(deps, other, elsewhere)).toEqual(pageExists);
  expect(await googleEvents(subject, ZETA)).toHaveLength(1);
}

async function provesSyncMadeMeetingNotReplayable(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const subject = memoryCalendar({
    pageSize: 5,
    calendars: [
      {
        calendarId: ZETA,
        events: [
          {
            id: 'synced1',
            status: 'confirmed',
            summary: 'Weekly sync',
            start: { dateTime: '2026-11-20T15:00:00Z' },
            end: { dateTime: '2026-11-20T16:00:00Z' },
          },
        ],
      },
    ],
  });
  const sourceId = await seedSource(db, { watcher: rig.ana, calendarId: ZETA });
  const source = must(await sourceById(db, sourceId));
  await syncSource({ ...joinDeps(db), calendar: subject.calendar, appOrigin: ORIGIN }, source, 5);
  const synced = must((await db.select().from(meetings))[0]);
  expect(synced.createdBy).toBe(rig.ana.identity);
  const fields = fieldsOf(synced.pageId, null);
  expect(await create(depsOf(db, null), rig.ana, fields)).toEqual(pageExists);
}

describe.skipIf(!testServer)('#254 create_meeting review two', () => {
  it('a lost calendar answer is reconciled by id: one Google event, one calendar_events row, calendar_create created', () =>
    withAppDatabase(provesLostAnswerReconciled));
  it('a lost answer that sync sees first joins the existing meeting, and a retry adds nothing', () =>
    withAppDatabase(provesSyncFirstThenRetry));
  it('a retry racing a lost create answer leaves calendar_create created', () =>
    withAppDatabase(provesRacingRetryKeepsCreated));
  it('retry_calendar_event uses the chosen calendar and the original attendees', () =>
    withAppDatabase(provesRetryUsesChosenCalendar));
  it('a create interrupted after the meeting row resumes its calendar step on replay', () =>
    withAppDatabase(provesInterruptedCreateResumes));
  it('create_meeting replays only the same person identical request and refuses any other reuse of the page id', () =>
    withAppDatabase(provesReplayRule));
  it('a sync-made meeting page id used in create_meeting answers page_exists', () =>
    withAppDatabase(provesSyncMadeMeetingNotReplayable));
});
