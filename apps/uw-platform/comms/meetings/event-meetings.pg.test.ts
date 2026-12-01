import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Principal } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { calendarEvents, meetings, pages } from '@uw/db/schema';
import { testServer, withAppDatabase } from '../../testing/postgres.ts';
import {
  AREA,
  ORIGIN,
  joinDeps,
  rigOf,
  seedEntity,
  seedSource,
} from '../../testing/meetings-rig.ts';
import { sourceById, type CalendarEventRow } from '../calendar/events.ts';
import { hookedDatabase, type DatabaseHooks } from '../testing/hooked-database.ts';
import { meetingCommands } from './commands.ts';
import { meetingForEvent, type EventJoin } from './event-meetings.ts';
import { lockedMeeting, meetingEntity, writeEntity } from './store.ts';

const CALENDAR = 'team@group.calendar.google.com';
const MOST_POLLS = 2000;

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('the row exists');
  return value;
}

type Setting = {
  readonly db: Database;
  readonly watcher: Principal;
  readonly join: (create: EventJoin['create']) => Promise<EventJoin>;
};

async function settingOf(db: Database, entityPageId: string | null): Promise<Setting> {
  const rig = await rigOf(db);
  const sourceId = await seedSource(db, { watcher: rig.ana, calendarId: CALENDAR, entityPageId });
  const eventRowId = randomUUID();
  await db.insert(calendarEvents).values({
    id: eventRowId,
    sourceId,
    eventId: 'evt-race',
    status: 'confirmed',
    summary: 'Weekly review',
    startsAt: new Date('2026-11-20T15:00:00.000Z'),
    endsAt: new Date('2026-11-20T16:00:00.000Z'),
    timeZone: 'Africa/Nairobi',
    zoomMeetingId: '81234567890',
    syncedAt: new Date('2026-11-20T12:00:00.000Z'),
  });
  const join = async (create: EventJoin['create']): Promise<EventJoin> => {
    const [event] = await db.select().from(calendarEvents).where(eq(calendarEvents.id, eventRowId));
    const source = must(await sourceById(db, sourceId));
    return {
      source,
      watcher: rig.ana,
      event: must<CalendarEventRow>(event),
      platformMeetingPageId: null,
      create,
    };
  };
  return { db, watcher: rig.ben, join };
}

async function syncedVia(db: Database, setting: Setting, create: EventJoin['create']) {
  return must(await meetingForEvent(joinDeps(db), await setting.join(create)));
}

async function entityOf(db: Database, pageId: string) {
  const row = must((await db.select().from(meetings).where(eq(meetings.pageId, pageId)))[0]);
  const entity = await db.transaction((tx) => meetingEntity(tx, pageId));
  return [row.entityJoin, entity];
}

async function setByPerson(db: Database, setting: Setting, pageId: string, entity: string) {
  const command = must(meetingCommands.get('set_meeting_entity'));
  const fields = { meetingPageId: pageId, entityPageId: entity, applyToSeries: false };
  const deps = { ...joinDeps(db), calendar: null, appOrigin: ORIGIN, watchToken: null };
  const done = await command({ ...deps, pushAddress: null, artifacts: null }, setting.watcher, {
    command: 'set_meeting_entity',
    requestId: randomUUID(),
    ...fields,
  });
  expect(done.ok).toBe(true);
}

async function provesPersonEntitySurvivesStaleRefresh(db: Database): Promise<void> {
  const source = await seedEntity(db, 'project', 'Calendar project');
  const chosen = await seedEntity(db, 'project', 'Chosen project');
  const setting = await settingOf(db, source);
  const first = await syncedVia(db, setting, 'in_window');
  expect(await entityOf(db, first.pageId)).toEqual(['calendar_source', source]);
  const hooks: DatabaseHooks = {
    beforeTransaction: () => setByPerson(db, setting, first.pageId, chosen),
  };
  const join = await setting.join('in_window');
  await meetingForEvent(joinDeps(hookedDatabase(db, hooks)), join);
  expect(await entityOf(db, first.pageId)).toEqual(['person', chosen]);
}

async function waitingOnLock(db: Database): Promise<boolean> {
  for (let poll = 0; poll < MOST_POLLS; poll += 1) {
    const [row] = await db.execute<{ waiting: number }>(
      sql`SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    if ((row?.waiting ?? 0) > 0) return true;
  }
  return false;
}

async function provesRefreshWaitsForPersonWrite(db: Database): Promise<void> {
  const source = await seedEntity(db, 'project', 'Calendar project');
  const chosen = await seedEntity(db, 'project', 'Chosen project');
  const setting = await settingOf(db, source);
  const first = await syncedVia(db, setting, 'in_window');
  const join = await setting.join('in_window');
  const refreshed = await db.transaction(async (tx) => {
    must(await lockedMeeting(tx, first.pageId));
    await writeEntity(tx, first.pageId, { entityPageId: chosen, join: 'person' });
    const running = meetingForEvent(joinDeps(db), join);
    expect(await waitingOnLock(db)).toBe(true);
    return { running };
  });
  await refreshed.running;
  expect(await entityOf(db, first.pageId)).toEqual(['person', chosen]);
}

async function meetingPageCount(db: Database): Promise<number> {
  const rows = await db
    .select({ id: pages.id })
    .from(pages)
    .where(and(eq(pages.type, 'meeting'), eq(pages.jdArea, AREA)));
  return rows.length;
}

async function provesConvergence(
  db: Database,
  setting: Setting,
  hooks: DatabaseHooks,
  other: () => Promise<{ pageId: string }>,
) {
  const raced = await syncedVia(hookedDatabase(db, hooks), setting, 'in_window');
  const won = await other();
  expect(raced.pageId).toBe(won.pageId);
  const event = (await setting.join('always')).event;
  const rows = await db.select().from(meetings).where(eq(meetings.calendarEventRowId, event.id));
  expect(rows.map((row) => row.pageId)).toEqual([won.pageId]);
  expect(await meetingPageCount(db)).toBe(1);
}

async function provesRacersBeforeInsertConverge(db: Database): Promise<void> {
  const setting = await settingOf(db, null);
  let won: Promise<{ pageId: string }> | null = null;
  const racer = () => {
    won ??= syncedVia(db, setting, 'always');
    return won;
  };
  const hooks: DatabaseHooks = {
    beforeInsert: {
      table: meetings,
      run: async () => {
        await racer();
      },
    },
  };
  await provesConvergence(db, setting, hooks, racer);
}

async function provesRacersBeforePageConverge(db: Database): Promise<void> {
  const setting = await settingOf(db, null);
  let won: Promise<{ pageId: string }> | null = null;
  const racer = () => {
    won ??= syncedVia(db, setting, 'always');
    return won;
  };
  const hooks: DatabaseHooks = {
    beforeTransaction: async () => {
      await racer();
    },
  };
  await provesConvergence(db, setting, hooks, racer);
}

describe.skipIf(!testServer)('#265 meetings found for calendar events', () => {
  it('F4 a person entity set after the meeting was read is not replaced by a calendar refresh', () =>
    withAppDatabase(provesPersonEntitySurvivesStaleRefresh));
  it('F4 a calendar refresh waits for a person entity write in flight and keeps it', () =>
    withAppDatabase(provesRefreshWaitsForPersonWrite));
  it('F10 a sync and a recording that both find no meeting converge on one meeting page', () =>
    withAppDatabase(provesRacersBeforeInsertConverge));
  it('F10 a creator that makes its page after a racer finished reuses the racer page', () =>
    withAppDatabase(provesRacersBeforePageConverge));
});
