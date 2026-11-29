import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { GoogleCalendarEvent } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { calendarEvents } from '@uw/db/schema';
import { testServer, withAppDatabase } from '../../testing/postgres.ts';
import { NOW, ORIGIN, joinDeps, rigOf, seedSource } from '../../testing/meetings-rig.ts';
import { memoryCalendar } from '../testing/memory-calendar.ts';
import type { CalendarApi } from './client.ts';
import { dirtySources, markDirty, sourceById } from './events.ts';
import {
  fullCalendarResync,
  syncDirtyCalendars,
  syncSource,
  type CalendarSyncDeps,
} from './sync.ts';

const LATER = new Date('2026-11-20T12:05:00.000Z');

function outOfWindow(calendarId: string, index: number): GoogleCalendarEvent {
  return {
    id: `${calendarId.slice(0, 5)}-${String(index).padStart(3, '0')}`,
    status: 'confirmed',
    summary: `Session ${index}`,
    start: { dateTime: '2027-06-01T15:00:00Z' },
    end: { dateTime: '2027-06-01T16:00:00Z' },
  };
}

function eventsOf(calendarId: string, count: number): GoogleCalendarEvent[] {
  return Array.from({ length: count }, (_, index) => outOfWindow(calendarId, index));
}

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('the row exists');
  return value;
}

function depsOf(db: Database, calendar: CalendarApi, at?: Date): CalendarSyncDeps {
  return { ...joinDeps(db, at), calendar, appOrigin: ORIGIN };
}

type Hook = (pageToken: string | null, page: { readonly final: boolean }) => Promise<void>;

function hooked(calendar: CalendarApi, hook: Hook): CalendarApi {
  return {
    ...calendar,
    changes: async (id, syncToken, pageToken) => {
      const answer = await calendar.changes(id, syncToken, pageToken);
      const final = answer.ok && answer.value.nextSyncToken !== undefined;
      await hook(pageToken, { final });
      return answer;
    },
  };
}

async function rowCount(db: Database, sourceId: string): Promise<number> {
  const rows = await db.select().from(calendarEvents).where(eq(calendarEvents.sourceId, sourceId));
  return rows.length;
}

async function provesLongCalendarResumes(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const calendarId = 'long@group.calendar.google.com';
  const subject = memoryCalendar({
    pageSize: 1,
    calendars: [{ calendarId, events: eventsOf(calendarId, 45) }],
  });
  const starts: (string | null)[] = [];
  const calendar = hooked(subject.calendar, async (pageToken) => {
    if (pageToken === null) starts.push(pageToken);
  });
  const sourceId = await seedSource(db, { watcher: rig.ana, calendarId });
  expect(await fullCalendarResync(depsOf(db, calendar))).toEqual({ incomplete: 1 });
  const partial = must(await sourceById(db, sourceId));
  expect([partial.pageToken, partial.syncToken]).toEqual(['page-40', null]);
  expect(await syncDirtyCalendars(depsOf(db, calendar, LATER))).toEqual({ ok: 1 });
  const done = must(await sourceById(db, sourceId));
  expect([await rowCount(db, sourceId), done.pageToken, done.syncToken === null]).toEqual([
    45,
    null,
    false,
  ]);
  expect(starts).toEqual([null]);
}

async function provesFairPasses(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const ids = ['large-1', 'large-2', 'large-3', 'large-4', 'large-5', 'small-1'].map(
    (name) => `${name}@group.calendar.google.com`,
  );
  const calendars = ids.map((calendarId) => ({
    calendarId,
    events: eventsOf(calendarId, calendarId.startsWith('small') ? 1 : 7),
  }));
  const calendar = memoryCalendar({ pageSize: 1, calendars }).calendar;
  const sources: string[] = [];
  for (const [index, calendarId] of ids.entries()) {
    const sourceId = await seedSource(db, { watcher: rig.ana, calendarId });
    await markDirty(db, sourceId, new Date(NOW.getTime() - (10 - index) * 60_000));
    sources.push(sourceId);
  }
  expect(await syncDirtyCalendars(depsOf(db, calendar))).toEqual({ incomplete: 5 });
  expect(await syncDirtyCalendars(depsOf(db, calendar, LATER))).toEqual({ ok: 5 });
  const rows = await Promise.all(sources.map(async (id) => must(await sourceById(db, id))));
  expect(rows.map((row) => row.walkedAt !== null)).toEqual(rows.map(() => true));
  const small = must(rows[5]);
  expect([small.lastSyncOutcome, small.dirtySince]).toEqual(['ok', null]);
  expect(rows.filter((row) => row.pageToken !== null).length).toBe(1);
}

async function provesSecondWalkerBusy(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const calendarId = 'busy@group.calendar.google.com';
  const subject = memoryCalendar({
    pageSize: 1,
    calendars: [{ calendarId, events: eventsOf(calendarId, 3) }],
  });
  const sourceId = await seedSource(db, { watcher: rig.ana, calendarId });
  const seen: unknown[] = [];
  let entered = false;
  const calendar = hooked(subject.calendar, async () => {
    if (entered) return;
    entered = true;
    const second = await syncSource(
      depsOf(db, subject.calendar),
      must(await sourceById(db, sourceId)),
      5,
    );
    seen.push(second, must(await sourceById(db, sourceId)).pageToken);
  });
  const first = await syncSource(depsOf(db, calendar), must(await sourceById(db, sourceId)), 5);
  expect(seen).toEqual(['busy', null]);
  expect(first).toBe('ok');
  expect(await rowCount(db, sourceId)).toBe(3);
}

async function provesPushDuringFinalPageKept(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const calendarId = 'push@group.calendar.google.com';
  const subject = memoryCalendar({
    pageSize: 2,
    calendars: [{ calendarId, events: eventsOf(calendarId, 3) }],
  });
  const sourceId = await seedSource(db, { watcher: rig.ana, calendarId });
  await markDirty(db, sourceId, NOW);
  const calendar = hooked(subject.calendar, async (_, page) => {
    if (page.final) await markDirty(db, sourceId, LATER);
  });
  const before = must(await sourceById(db, sourceId));
  expect(await syncSource(depsOf(db, calendar), before, 5)).toBe('ok');
  const after = must(await sourceById(db, sourceId));
  expect(after.syncToken).not.toBeNull();
  expect(after.dirtySince).toEqual(NOW);
  expect(after.dirtyGeneration).toBe(before.dirtyGeneration + 1);
  expect((await dirtySources(db, 5)).map((row) => row.id)).toEqual([sourceId]);
  expect(await syncSource(depsOf(db, subject.calendar, LATER), after, 5)).toBe('ok');
  expect(must(await sourceById(db, sourceId)).dirtySince).toBeNull();
}

describe.skipIf(!testServer)('F6 and F7 calendar walks', () => {
  it('a push between the final list response and recordSync keeps the source dirty', () =>
    withAppDatabase(provesPushDuringFinalPageKept));
  it('a calendar over 40 pages resumes across runs and advances its token', () =>
    withAppDatabase(provesLongCalendarResumes));
  it('repeated minute passes serve every dirty calendar, not only the oldest five', () =>
    withAppDatabase(provesFairPasses));
  it('a second walker on a claimed source is busy and moves nothing', () =>
    withAppDatabase(provesSecondWalkerBusy));
});
