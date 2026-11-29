import { z } from 'zod';
import type { AttendeeResponse, EntityJoin, GoogleCalendarEvent, PageType } from '@uw/contracts';
import { parseDate } from '@uw/core/dates';

export const MEETING_ENTITY_REL = 'meeting.entity';
export const ZOOM_JOIN_WINDOW_MS = 2 * 60 * 60 * 1000;
export const CASCADE_TYPES: readonly PageType[] = [
  'portfolio',
  'program',
  'project',
  'product',
  'okr',
];

const ZOOM_JOIN = /zoom\.us\/j\/(\d{9,13})/;
const PAGE_LINK =
  /(https?:\/\/[^\s/<>"')]+)\/pages\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?![0-9a-f-])/gi;
const MOST_PAGE_LINKS = 20;
const MOST_SUMMARY = 500;
const instantSchema = z.iso.datetime({ offset: true });
const timeZoneText = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_+/-]{0,63}$/)
  .nullable()
  .catch(null);

const responses: ReadonlyMap<string, AttendeeResponse> = new Map([
  ['needsAction', 'needs_action'],
  ['declined', 'declined'],
  ['tentative', 'tentative'],
  ['accepted', 'accepted'],
]);

const unattendedRank: Readonly<Partial<Record<EntityJoin, number>>> = {
  agenda_link: 1,
  series: 2,
  topic_link: 3,
  calendar_source: 4,
  none: 9,
};

type MirroredAttendee = { readonly email: string; readonly response: AttendeeResponse };

export type MirroredEvent = {
  readonly eventId: string;
  readonly icalUid: string | null;
  readonly recurringEventId: string | null;
  readonly status: GoogleCalendarEvent['status'];
  readonly summary: string;
  readonly description: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly allDay: boolean;
  readonly timeZone: string | null;
  readonly organizerEmail: string | null;
  readonly zoomMeetingId: string | null;
  readonly platformPageIds: readonly string[];
  readonly platformMeetingPageId: string | null;
  readonly htmlLink: string | null;
  readonly etag: string | null;
  readonly sourceUpdatedAt: Date | null;
  readonly attendees: readonly MirroredAttendee[];
};

export type EntityOffer = { readonly join: EntityJoin; readonly entityPageId: string };
type CurrentEntity = { readonly join: EntityJoin; readonly entityPageId: string | null };

export function zoomMeetingIdOf(event: GoogleCalendarEvent): string | null {
  const texts = [
    ...(event.conferenceData?.entryPoints ?? []).map((entry) => entry.uri ?? ''),
    event.location ?? '',
    event.description ?? '',
  ];
  for (const text of texts) {
    const found = ZOOM_JOIN.exec(text)?.[1];
    if (found !== undefined) return found;
  }
  return null;
}

export function platformPageIdsOf(text: string, appOrigin: string | null): readonly string[] {
  if (appOrigin === null || appOrigin === '') return [];
  const origin = appOrigin.replace(/\/+$/, '').toLowerCase();
  const ids = [...text.matchAll(PAGE_LINK)].flatMap((match) =>
    match[1]?.toLowerCase() === origin && match[2] !== undefined ? [match[2].toLowerCase()] : [],
  );
  return [...new Set(ids)].slice(0, MOST_PAGE_LINKS);
}

export function attendeeResponseOf(raw: string | undefined): AttendeeResponse {
  return (raw === undefined ? undefined : responses.get(raw)) ?? 'needs_action';
}

type When = NonNullable<GoogleCalendarEvent['start']>;

function instantOf(when: When | undefined): { readonly at: Date; readonly allDay: boolean } | null {
  if (when?.dateTime !== undefined && instantSchema.safeParse(when.dateTime).success) {
    return { at: new Date(when.dateTime), allDay: false };
  }
  if (when?.date === undefined) return null;
  try {
    return { at: parseDate(when.date), allDay: true };
  } catch {
    return null;
  }
}

function lowerOrNull(text: string | undefined): string | null {
  const trimmed = text?.trim().toLowerCase() ?? '';
  return trimmed === '' ? null : trimmed;
}

function attendeesOf(event: GoogleCalendarEvent): readonly MirroredAttendee[] {
  const seen = new Map<string, MirroredAttendee>();
  for (const attendee of event.attendees ?? []) {
    const email = lowerOrNull(attendee.email);
    if (email === null || seen.has(email)) continue;
    seen.set(email, { email, response: attendeeResponseOf(attendee.responseStatus) });
  }
  return [...seen.values()];
}

function updatedOf(event: GoogleCalendarEvent): Date | null {
  return event.updated !== undefined && instantSchema.safeParse(event.updated).success
    ? new Date(event.updated)
    : null;
}

function platformPageOf(event: GoogleCalendarEvent): string | null {
  const id = event.extendedProperties?.private?.['uwMeetingPageId'];
  return z.uuid().safeParse(id).success ? (id ?? null) : null;
}

type Span = { readonly startsAt: Date; readonly endsAt: Date; readonly allDay: boolean };

function spanOf(event: GoogleCalendarEvent): Span | null {
  const start = instantOf(event.start);
  const end = instantOf(event.end);
  if (start === null || end === null || end.at <= start.at) return null;
  return { startsAt: start.at, endsAt: end.at, allDay: start.allDay };
}

function identityOf(event: GoogleCalendarEvent) {
  return {
    eventId: event.id,
    icalUid: event.iCalUID ?? null,
    recurringEventId: event.recurringEventId ?? null,
    status: event.status,
    htmlLink: event.htmlLink ?? null,
    etag: event.etag ?? null,
    sourceUpdatedAt: updatedOf(event),
  };
}

function textsOf(event: GoogleCalendarEvent, appOrigin: string | null) {
  const description = event.description ?? '';
  return {
    summary: (event.summary ?? '').slice(0, MOST_SUMMARY),
    description,
    timeZone: timeZoneText.parse(event.start?.timeZone ?? null),
    organizerEmail: lowerOrNull(event.organizer?.email),
    zoomMeetingId: zoomMeetingIdOf(event),
    platformPageIds: platformPageIdsOf(description, appOrigin),
    platformMeetingPageId: platformPageOf(event),
  };
}

export type UnmirroredReason = 'private' | 'unspannable';

function withheldFrom(event: GoogleCalendarEvent): boolean {
  return event.visibility === 'private' || event.visibility === 'confidential';
}

export function unmirroredReason(event: GoogleCalendarEvent): UnmirroredReason | null {
  if (withheldFrom(event)) return 'private';
  return spanOf(event) === null ? 'unspannable' : null;
}

export function mirroredEventOf(
  event: GoogleCalendarEvent,
  appOrigin: string | null,
): MirroredEvent | null {
  if (withheldFrom(event)) return null;
  const span = spanOf(event);
  if (span === null) return null;
  return {
    ...identityOf(event),
    ...textsOf(event, appOrigin),
    ...span,
    attendees: attendeesOf(event),
  };
}

export function soleMatch<T extends { readonly startsAt: Date }>(
  candidates: readonly T[],
  at: Date,
): T | null {
  const within = candidates.filter(
    (candidate) => Math.abs(candidate.startsAt.getTime() - at.getTime()) <= ZOOM_JOIN_WINDOW_MS,
  );
  return within.length === 1 ? (within[0] ?? null) : null;
}

export function entityDecision(
  current: CurrentEntity,
  offers: readonly EntityOffer[],
): EntityOffer | null {
  const currentRank = unattendedRank[current.join];
  if (currentRank === undefined) return null;
  const ranked = offers
    .filter((offer) => unattendedRank[offer.join] !== undefined)
    .sort((a, b) => (unattendedRank[a.join] ?? 9) - (unattendedRank[b.join] ?? 9));
  const best = ranked[0];
  if (best === undefined || (unattendedRank[best.join] ?? 9) > currentRank) return null;
  const same = best.join === current.join && best.entityPageId === current.entityPageId;
  return same ? null : best;
}

export function meetingEventIdOf(pageId: string): string {
  return pageId.replaceAll('-', '').toLowerCase();
}
