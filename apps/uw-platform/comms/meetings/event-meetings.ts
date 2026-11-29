import { entityJoinSchema } from '@uw/contracts';
import type { Principal } from '@uw/core/principal';
import type { Database } from '@uw/db/client';
import { ensureMeetingPage } from '../../pages/meeting-pages.ts';
import { readPage } from '../../pages/store.ts';
import { personByEmail } from '../../people/directory.ts';
import type { CalendarEventRow, CalendarSource } from '../calendar/events.ts';
import { derivedUuid } from '../chat/ids.ts';
import { CASCADE_TYPES, entityDecision, type EntityOffer } from './joins.ts';
import {
  ensureSeries,
  insertMeeting,
  lockedMeeting,
  meetingByEvent,
  meetingByPage,
  meetingEntity,
  setCalendarFacts,
  setSeriesOf,
  writeEntity,
  type MeetingRow,
} from './store.ts';

export type JoinDeps = {
  readonly db: Database;
  readonly now: () => Date;
  readonly newId: () => string;
  readonly traceId: string;
};

export type EventJoin = {
  readonly source: CalendarSource;
  readonly watcher: Principal;
  readonly event: CalendarEventRow;
  readonly platformMeetingPageId: string | null;
  readonly create: 'in_window' | 'always';
};

const DAY_MS = 86_400_000;
const WINDOW_BEHIND_DAYS = 14;
const WINDOW_AHEAD_DAYS = 60;

function inWindow(event: CalendarEventRow, now: Date): boolean {
  const from = now.getTime() - WINDOW_BEHIND_DAYS * DAY_MS;
  const to = now.getTime() + WINDOW_AHEAD_DAYS * DAY_MS;
  const at = event.startsAt.getTime();
  return at >= from && at <= to;
}

function mayCreate(join: EventJoin, now: Date): boolean {
  if (join.event.status === 'cancelled' || join.event.allDay) return false;
  return join.create === 'always' || inWindow(join.event, now);
}

async function agendaOffers(deps: JoinDeps, join: EventJoin): Promise<EntityOffer[]> {
  const offers: EntityOffer[] = [];
  for (const pageId of join.event.platformPageIds) {
    const page = await readPage(deps.db, join.watcher, pageId, deps.now());
    if (page !== null && CASCADE_TYPES.includes(page.type) && page.status !== 'retired') {
      offers.push({ join: 'agenda_link', entityPageId: page.id });
    }
  }
  return offers.slice(0, 1);
}

async function offersFor(
  deps: JoinDeps,
  join: EventJoin,
  seriesEntity: string | null,
): Promise<EntityOffer[]> {
  const offers = await agendaOffers(deps, join);
  if (seriesEntity !== null) offers.push({ join: 'series', entityPageId: seriesEntity });
  if (join.source.entityPageId !== null) {
    offers.push({ join: 'calendar_source', entityPageId: join.source.entityPageId });
  }
  return offers;
}

async function joinSeries(deps: JoinDeps, join: EventJoin, meeting: MeetingRow) {
  const series = await ensureSeries(
    deps.db,
    {
      jdArea: meeting.jdArea,
      sourceId: join.source.id,
      recurringEventId: join.event.recurringEventId,
      zoomMeetingId: join.event.recurringEventId === null ? null : join.event.zoomMeetingId,
    },
    { id: deps.newId(), by: join.watcher.identity, at: deps.now() },
  );
  if (series !== null && meeting.seriesId !== series.id) {
    await setSeriesOf(deps.db, meeting.pageId, series.id);
  }
  return series?.entityPageId ?? null;
}

async function refresh(deps: JoinDeps, join: EventJoin, meeting: MeetingRow): Promise<MeetingRow> {
  const seriesEntity = await joinSeries(deps, join, meeting);
  const offers = await offersFor(deps, join, seriesEntity);
  await deps.db.transaction(async (tx) => {
    const locked = await lockedMeeting(tx, meeting.pageId);
    if (locked === null) return;
    await setCalendarFacts(tx, meeting.pageId, {
      startsAt: join.event.startsAt,
      endsAt: join.event.endsAt,
      timeZone: join.event.timeZone,
      calendarEventRowId: join.event.id,
      zoomMeetingId: join.event.zoomMeetingId,
    });
    const current = {
      join: entityJoinSchema.parse(locked.entityJoin),
      entityPageId: await meetingEntity(tx, meeting.pageId),
    };
    const decision = entityDecision(current, offers);
    if (decision !== null) await writeEntity(tx, meeting.pageId, decision);
  });
  return (await meetingByPage(deps.db, meeting.pageId)) ?? meeting;
}

async function created(deps: JoinDeps, join: EventJoin): Promise<MeetingRow | null> {
  const { event, source, watcher } = join;
  const at = deps.now();
  const page = await ensureMeetingPage(
    deps.db,
    watcher,
    {
      pageId: await derivedUuid(`calendar-event:${event.id}:meeting-page`),
      requestId: deps.newId(),
      jdArea: source.jdArea,
      title: event.summary.trim() === '' ? 'Meeting' : event.summary,
      startsAt: event.startsAt,
      timeZone: event.timeZone,
      parentId: null,
      bodyMd: '',
    },
    { traceId: deps.traceId, at },
  );
  if (!page.ok) return null;
  const organizer =
    event.organizerEmail === null ? null : await personByEmail(deps.db, event.organizerEmail);
  await insertMeeting(deps.db, {
    pageId: page.pageId,
    jdArea: source.jdArea,
    calendarEventRowId: event.id,
    zoomMeetingId: event.zoomMeetingId,
    organizerPersonId: organizer?.personId ?? null,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    timeZone: event.timeZone,
    createdBy: watcher.identity,
    createdAt: at,
  });
  return meetingByEvent(deps.db, event.id);
}

async function existing(deps: JoinDeps, join: EventJoin): Promise<MeetingRow | null> {
  const byEvent = await meetingByEvent(deps.db, join.event.id);
  if (byEvent !== null || join.platformMeetingPageId === null) return byEvent;
  const byPage = await meetingByPage(deps.db, join.platformMeetingPageId);
  const free = byPage !== null && byPage.calendarEventRowId === null;
  return free && byPage.jdArea === join.source.jdArea ? byPage : null;
}

export async function meetingForEvent(deps: JoinDeps, join: EventJoin): Promise<MeetingRow | null> {
  const found = await existing(deps, join);
  if (found !== null) return refresh(deps, join, found);
  if (!mayCreate(join, deps.now())) return null;
  const made = await created(deps, join);
  return made === null ? null : refresh(deps, join, made);
}
