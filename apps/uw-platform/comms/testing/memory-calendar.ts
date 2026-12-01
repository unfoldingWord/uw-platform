import {
  googleCalendarEventSchema,
  type GoogleCalendarEvent,
  type GoogleEventsPage,
} from '@uw/contracts';
import { refusal, success } from '../outbound/bounded.ts';
import {
  draftBody,
  type CalendarApi,
  type CalendarChannel,
  type CalendarOutcome,
} from '../calendar/client.ts';
import type { CalendarFailure, CalendarSubject, CalendarWorld } from './calendar-contract.ts';

type Entry = { readonly event: GoogleCalendarEvent; readonly version: number };

export type CalendarService = {
  changes(
    calendarId: string,
    syncToken: string | null,
    pageToken: string | null,
  ): CalendarOutcome<GoogleEventsPage>;
  insert(calendarId: string, body: unknown): CalendarOutcome<GoogleCalendarEvent>;
  event(calendarId: string, eventId: string): CalendarOutcome<GoogleCalendarEvent>;
  watch(
    calendarId: string,
    channelId: string,
    expiresAt: Date | null,
  ): CalendarOutcome<CalendarChannel>;
  stop(channelId: string, resourceId: string): CalendarOutcome<null>;
  expireSyncTokens(): void;
  channels(): readonly string[];
  update(calendarId: string, event: GoogleCalendarEvent): void;
  purge(calendarId: string, eventId: string): void;
};

export type MemoryCalendar = CalendarSubject &
  Pick<CalendarService, 'update' | 'purge' | 'channels'>;

const CLIENT_EVENT_ID = /^[a-v0-9]{5,1024}$/;

function pageOf(
  entries: readonly Entry[],
  offset: number,
  pageSize: number,
  syncToken: () => string,
): GoogleEventsPage {
  const items = entries.slice(offset, offset + pageSize).map((entry) => entry.event);
  const next = offset + pageSize;
  return next < entries.length
    ? { items, nextPageToken: `page-${next}` }
    : { items, nextSyncToken: syncToken() };
}

function offsetOf(pageToken: string | null): number | null {
  if (pageToken === null) return 0;
  const match = /^page-(\d+)$/.exec(pageToken);
  return match === null ? null : Number(match[1]);
}

function sinceOf(syncToken: string | null, epoch: number): number | 'expired' | null {
  if (syncToken === null) return null;
  const match = /^sync-(\d+)-(\d+)$/.exec(syncToken);
  if (match === null || Number(match[1]) !== epoch) return 'expired';
  return Number(match[2]);
}

function clientIdOf(fields: object): string | null | 'refused' {
  const id: unknown = 'id' in fields ? fields.id : undefined;
  if (id === undefined) return null;
  return typeof id === 'string' && CLIENT_EVENT_ID.test(id) ? id : 'refused';
}

function writes(
  calendars: Map<string, Entry[]>,
  nextVersion: () => number,
): Pick<CalendarService, 'insert' | 'event'> {
  let inserted = 0;
  return {
    insert: (calendarId, body) => {
      const entries = calendars.get(calendarId);
      const fields = typeof body === 'object' && body !== null ? body : {};
      const clientId = clientIdOf(fields);
      const taken = entries?.some((entry) => entry.event.id === clientId) ?? false;
      if (clientId === 'refused' || taken) return refusal('refused');
      const id = clientId ?? `evt-inserted-${++inserted}`;
      const event = googleCalendarEventSchema.safeParse({ ...fields, id, status: 'confirmed' });
      if (entries === undefined || !event.success) return refusal('refused');
      entries.push({ event: event.data, version: nextVersion() });
      return success(event.data);
    },
    event: (calendarId, eventId) => {
      const found = calendars.get(calendarId)?.find((entry) => entry.event.id === eventId);
      return found === undefined ? refusal('refused') : success(found.event);
    },
  };
}

function edits(
  calendars: Map<string, Entry[]>,
  nextVersion: () => number,
): Pick<CalendarService, 'update' | 'purge'> {
  return {
    update: (calendarId, event) => {
      const kept = (calendars.get(calendarId) ?? []).filter((entry) => entry.event.id !== event.id);
      calendars.set(calendarId, [...kept, { event, version: nextVersion() }]);
    },
    purge: (calendarId, eventId) => {
      const kept = (calendars.get(calendarId) ?? []).filter((entry) => entry.event.id !== eventId);
      calendars.set(calendarId, kept);
    },
  };
}

export function calendarService(world: CalendarWorld): CalendarService {
  let version = 0;
  let epoch = 1;
  const calendars = new Map<string, Entry[]>(
    world.calendars.map((calendar) => [
      calendar.calendarId,
      calendar.events.map((event) => ({ event, version: ++version })),
    ]),
  );
  const channels = new Map<string, string>();
  return {
    changes: (calendarId, syncToken, pageToken) => {
      const entries = calendars.get(calendarId);
      const since = sinceOf(syncToken, epoch);
      const offset = offsetOf(pageToken);
      if (entries === undefined || offset === null) return refusal('refused');
      if (since === 'expired') return refusal('token_expired');
      const changed = entries.filter((entry) => since === null || entry.version > since);
      return success(pageOf(changed, offset, world.pageSize, () => `sync-${epoch}-${version}`));
    },
    watch: (calendarId, channelId, expiresAt) => {
      if (!calendars.has(calendarId)) return refusal('refused');
      const resourceId = `resource-${encodeURIComponent(calendarId)}`;
      channels.set(channelId, resourceId);
      return success({ channelId, resourceId, expiresAt });
    },
    stop: (channelId, resourceId) => {
      if (channels.get(channelId) !== resourceId) return refusal('refused');
      channels.delete(channelId);
      return success(null);
    },
    expireSyncTokens: () => {
      epoch += 1;
    },
    channels: () => [...channels.keys()],
    ...writes(calendars, () => ++version),
    ...edits(calendars, () => ++version),
  };
}

export function memoryCalendar(world: CalendarWorld): MemoryCalendar {
  const service = calendarService(world);
  let failure: CalendarFailure | null = null;
  const run = async <T>(work: () => CalendarOutcome<T>): Promise<CalendarOutcome<T>> => {
    const next = failure;
    failure = null;
    if (next === null) return work();
    if (next === 'lost') work();
    return refusal(next === 'garbage' ? 'refused' : 'unreachable');
  };
  const calendar: CalendarApi = {
    changes: (id, syncToken, pageToken) => run(() => service.changes(id, syncToken, pageToken)),
    insert: (id, draft) => run(() => service.insert(id, draftBody(draft))),
    event: (id, eventId) => run(() => service.event(id, eventId)),
    watch: (id, watch) => run(() => service.watch(id, watch.channelId, watch.expiresAt)),
    stop: (channel) => run(() => service.stop(channel.channelId, channel.resourceId)),
  };
  return {
    calendar,
    failNext: (next) => {
      failure = next;
    },
    expireSyncTokens: service.expireSyncTokens,
    channels: service.channels,
    update: service.update,
    purge: service.purge,
  };
}
