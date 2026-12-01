import type { CommsCommandOf, ErrorReason, Page } from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import { createPageAs, readPage } from '../../pages/store.ts';
import { personById } from '../../people/directory.ts';
import { sourceById, type CalendarSource } from '../calendar/events.ts';
import {
  createCalendarEvent,
  persistedSource,
  type CreateDeps,
  type MeetingCreateAsk,
} from './create-calendar.ts';
import { createDigestOf } from './create-inputs.ts';
import {
  insertMeeting,
  insertMeetingCreate,
  meetingByPage,
  meetingCreateOf,
  setCalendarCreate,
  writeEntity,
  type MeetingRow,
} from './store.ts';

export type { CreateDeps } from './create-calendar.ts';

export type MeetingCommandResult =
  | { readonly ok: true; readonly id: string; readonly detail: string | null }
  | { readonly ok: false; readonly reason: ErrorReason };

type CreateMeeting = CommsCommandOf<'create_meeting'>;

const MOST_ATTENDEES = 200;
const pageExists: MeetingCommandResult = { ok: false, reason: 'page_exists' };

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

function pageMatches(page: Page, command: CreateMeeting): boolean {
  return (
    page.id === command.pageId &&
    page.type === 'meeting' &&
    page.jdArea === command.jdArea &&
    page.slug === command.slug &&
    page.title === command.title &&
    page.frontmatter['timeZone'] === command.timeZone
  );
}

async function meetingFor(
  deps: CreateDeps,
  actor: Principal,
  command: CreateMeeting,
  ask: MeetingCreateAsk,
): Promise<boolean> {
  return deps.db.transaction(async (tx) => {
    const row = await insertMeeting(tx, {
      pageId: command.pageId,
      jdArea: command.jdArea,
      organizerPersonId: actor.personId,
      startsAt: new Date(command.startsAt),
      endsAt: new Date(command.endsAt),
      timeZone: command.timeZone,
      createdBy: actor.identity,
      createdAt: deps.now(),
    });
    if (row === null) return false;
    await insertMeetingCreate(tx, { pageId: command.pageId, ...ask });
    const entity = command.entityPageId;
    if (entity !== null) {
      await writeEntity(tx, command.pageId, { entityPageId: entity, join: 'created' });
    }
    return true;
  });
}

async function calendarStepFor(
  deps: CreateDeps,
  meeting: MeetingRow,
  ask: MeetingCreateAsk,
  title: string,
): Promise<MeetingCommandResult> {
  const source = await persistedSource(deps, meeting, ask);
  if (source === null) return { ok: false, reason: 'calendar_not_watched' };
  const step = { meeting, source, title, attendees: ask.attendees };
  return { ok: true, id: meeting.pageId, detail: await createCalendarEvent(deps, step) };
}

async function replayed(
  deps: CreateDeps,
  actor: Principal,
  existing: MeetingRow,
  digest: string,
): Promise<MeetingCommandResult> {
  const ask = await meetingCreateOf(deps.db, existing.pageId);
  if (existing.createdBy !== actor.identity || ask?.requestDigest !== digest) return pageExists;
  const page = await readPage(deps.db, actor, existing.pageId, deps.now());
  if (page === null) return pageExists;
  const interrupted =
    existing.calendarCreate === 'not_asked' && existing.calendarEventRowId === null;
  if (!interrupted || ask.calendarSourceId === null) {
    return { ok: true, id: existing.pageId, detail: existing.calendarCreate };
  }
  return calendarStepFor(deps, existing, ask, page.title);
}

async function firstCreate(
  deps: CreateDeps,
  actor: Principal,
  command: CreateMeeting,
  asked: { readonly source: CalendarSource | null; readonly requestDigest: string },
): Promise<MeetingCommandResult> {
  const { source, requestDigest } = asked;
  const page = await pageFor(deps, actor, command);
  if (!page.ok) return { ok: false, reason: page.reason };
  if (!pageMatches(page.page, command)) return pageExists;
  const attendees =
    source === null
      ? []
      : await attendeeEmails(deps, command.attendeePersonIds, command.guestEmails);
  const ask = { requestDigest, calendarSourceId: source?.id ?? null, attendees };
  const inserted = await meetingFor(deps, actor, command, ask);
  const meeting = await meetingByPage(deps.db, command.pageId);
  if (meeting === null) return { ok: false, reason: 'meeting_not_found' };
  if (!inserted) return replayed(deps, actor, meeting, requestDigest);
  if (source === null) return { ok: true, id: meeting.pageId, detail: 'not_asked' };
  return calendarStepFor(deps, meeting, ask, command.title);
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
  const requestDigest = await createDigestOf(command);
  const existing = await meetingByPage(deps.db, command.pageId);
  if (existing !== null) return replayed(deps, actor, existing, requestDigest);
  return firstCreate(deps, actor, command, { source, requestDigest });
}

export async function retryCalendarEvent(
  deps: CreateDeps,
  actor: Principal,
  command: CommsCommandOf<'retry_calendar_event'>,
): Promise<MeetingCommandResult> {
  const meeting = await meetingByPage(deps.db, command.meetingPageId);
  if (meeting === null) return { ok: false, reason: 'meeting_not_found' };
  if (!writes(actor, meeting.jdArea, deps.now())) return { ok: false, reason: 'not_permitted' };
  if (meeting.calendarEventRowId !== null) {
    if (meeting.calendarCreate !== 'created') {
      await setCalendarCreate(deps.db, meeting.pageId, 'created');
    }
    return { ok: true, id: meeting.pageId, detail: 'created' };
  }
  const page = await readPage(deps.db, actor, meeting.pageId, deps.now());
  if (page === null) return { ok: false, reason: 'meeting_not_found' };
  const ask = await meetingCreateOf(deps.db, meeting.pageId);
  if (ask === null) return { ok: false, reason: 'calendar_not_watched' };
  return calendarStepFor(deps, meeting, ask, page.title);
}
