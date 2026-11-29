import type { CommsCommandOf, ErrorReason } from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Database } from '@uw/db/client';
import { createPageAs, readPage } from '../../pages/store.ts';
import { personById } from '../../people/directory.ts';
import type { CalendarApi } from '../calendar/client.ts';
import { sourceById, sourcesInArea, upsertEvent, type CalendarSource } from '../calendar/events.ts';
import { mirroredEventOf } from './joins.ts';
import {
  insertMeeting,
  meetingByPage,
  setCalendarCreate,
  setCalendarFacts,
  writeEntity,
  type MeetingRow,
} from './store.ts';

export type CreateDeps = {
  readonly db: Database;
  readonly calendar: CalendarApi | null;
  readonly appOrigin: string | null;
  readonly now: () => Date;
  readonly newId: () => string;
  readonly traceId: string;
};

export type MeetingCommandResult =
  | { readonly ok: true; readonly id: string; readonly detail: string | null }
  | { readonly ok: false; readonly reason: ErrorReason };

type CreateMeeting = CommsCommandOf<'create_meeting'>;

const MOST_ATTENDEES = 200;

function writes(actor: Principal, area: string, at: Date): boolean {
  return actor.kind === 'person' && can(actor, 'write', { kind: 'area', area }, at);
}

async function watchedSource(
  deps: CreateDeps,
  command: CreateMeeting,
): Promise<CalendarSource | null | 'calendar_not_watched'> {
  if (command.calendarSourceId === null) return null;
  const source = await sourceById(deps.db, command.calendarSourceId);
  const usable =
    source !== null && source.jdArea === command.jdArea && source.pausedReason === null;
  return usable ? source : 'calendar_not_watched';
}

async function attendeeEmails(
  deps: CreateDeps,
  personIds: readonly string[],
  guests: readonly string[],
): Promise<readonly string[]> {
  const emails: string[] = [];
  for (const personId of new Set(personIds)) {
    const person = await personById(deps.db, personId);
    if (person?.status === 'active') emails.push(person.email);
  }
  const all = [...emails, ...guests.map((guest) => guest.toLowerCase())];
  return [...new Set(all)].slice(0, MOST_ATTENDEES);
}

type CalendarAsk = {
  readonly meeting: MeetingRow;
  readonly source: CalendarSource;
  readonly title: string;
  readonly attendees: readonly string[];
};

async function createCalendarEvent(
  deps: CreateDeps,
  ask: CalendarAsk,
): Promise<MeetingRow['calendarCreate']> {
  if (deps.calendar === null) {
    await setCalendarCreate(deps.db, ask.meeting.pageId, 'not_wired');
    return 'not_wired';
  }
  const link =
    deps.appOrigin === null
      ? null
      : `${deps.appOrigin.replace(/\/+$/, '')}/pages/${ask.meeting.pageId}`;
  const inserted = await deps.calendar.insert(ask.source.googleCalendarId, {
    summary: ask.title,
    description: link,
    startsAt: ask.meeting.startsAt,
    endsAt: ask.meeting.endsAt,
    timeZone: ask.meeting.timeZone ?? 'UTC',
    attendees: ask.attendees,
  });
  const mirrored = inserted.ok ? mirroredEventOf(inserted.value, deps.appOrigin) : null;
  if (mirrored === null) {
    await setCalendarCreate(deps.db, ask.meeting.pageId, 'failed');
    return 'failed';
  }
  await deps.db.transaction(async (tx) => {
    const row = await upsertEvent(
      tx,
      { id: deps.newId(), sourceId: ask.source.id, at: deps.now() },
      mirrored,
    );
    await setCalendarFacts(tx, ask.meeting.pageId, { ...mirrored, calendarEventRowId: row.id });
    await setCalendarCreate(tx, ask.meeting.pageId, 'created');
  });
  return 'created';
}

async function refusalOf(
  deps: CreateDeps,
  actor: Principal,
  command: CreateMeeting,
): Promise<ErrorReason | null> {
  const at = deps.now();
  if (!writes(actor, command.jdArea, at)) return 'not_permitted';
  if (command.entityPageId === null) return null;
  return (await readPage(deps.db, actor, command.entityPageId, at)) === null
    ? 'page_not_found'
    : null;
}

async function pageFor(deps: CreateDeps, actor: Principal, command: CreateMeeting) {
  return createPageAs(
    deps.db,
    actor,
    {
      command: 'create_page',
      requestId: command.requestId,
      pageId: command.pageId,
      type: 'meeting',
      jdArea: command.jdArea,
      slug: command.slug,
      title: command.title,
      parentId: null,
      frontmatter: { timeZone: command.timeZone },
      bodyMd: '',
      status: 'active',
    },
    { traceId: deps.traceId, at: deps.now(), writer: null },
  );
}

async function meetingFor(deps: CreateDeps, actor: Principal, command: CreateMeeting) {
  await insertMeeting(deps.db, {
    pageId: command.pageId,
    jdArea: command.jdArea,
    organizerPersonId: actor.personId,
    startsAt: new Date(command.startsAt),
    endsAt: new Date(command.endsAt),
    timeZone: command.timeZone,
    createdBy: actor.identity,
    createdAt: deps.now(),
  });
  const entity = command.entityPageId;
  if (entity !== null) {
    await deps.db.transaction((tx) =>
      writeEntity(tx, command.pageId, { entityPageId: entity, join: 'created' }),
    );
  }
  return meetingByPage(deps.db, command.pageId);
}

export async function createMeeting(
  deps: CreateDeps,
  actor: Principal,
  command: CreateMeeting,
): Promise<MeetingCommandResult> {
  const refused = await refusalOf(deps, actor, command);
  if (refused !== null) return { ok: false, reason: refused };
  const source = await watchedSource(deps, command);
  if (source === 'calendar_not_watched') return { ok: false, reason: source };
  const existing = await meetingByPage(deps.db, command.pageId);
  if (existing !== null) return { ok: true, id: existing.pageId, detail: existing.calendarCreate };
  const page = await pageFor(deps, actor, command);
  if (!page.ok) return { ok: false, reason: page.reason };
  const meeting = await meetingFor(deps, actor, command);
  if (meeting === null) return { ok: false, reason: 'meeting_not_found' };
  if (source === null) return { ok: true, id: meeting.pageId, detail: 'not_asked' };
  const attendees = await attendeeEmails(deps, command.attendeePersonIds, command.guestEmails);
  const outcome = await createCalendarEvent(deps, {
    meeting,
    source,
    title: command.title,
    attendees,
  });
  return { ok: true, id: meeting.pageId, detail: outcome };
}

export async function retryCalendarEvent(
  deps: CreateDeps,
  actor: Principal,
  command: CommsCommandOf<'retry_calendar_event'>,
): Promise<MeetingCommandResult> {
  const meeting = await meetingByPage(deps.db, command.meetingPageId);
  if (meeting === null) return { ok: false, reason: 'meeting_not_found' };
  if (!writes(actor, meeting.jdArea, deps.now())) return { ok: false, reason: 'not_permitted' };
  if (meeting.calendarEventRowId !== null)
    return { ok: true, id: meeting.pageId, detail: 'created' };
  const [source] = (await sourcesInArea(deps.db, meeting.jdArea)).filter(
    (row) => row.pausedReason === null,
  );
  if (source === undefined) return { ok: false, reason: 'calendar_not_watched' };
  const page = await readPage(deps.db, actor, meeting.pageId, deps.now());
  if (page === null) return { ok: false, reason: 'meeting_not_found' };
  const organizer = actor.email === null ? [] : [actor.email];
  const outcome = await createCalendarEvent(deps, {
    meeting,
    source,
    title: page.title,
    attendees: organizer,
  });
  return { ok: true, id: meeting.pageId, detail: outcome };
}
