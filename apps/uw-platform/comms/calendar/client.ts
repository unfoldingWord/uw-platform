import { z } from 'zod';
import {
  googleCalendarEventSchema,
  googleEventsPageSchema,
  type GoogleCalendarEvent,
  type GoogleEventsPage,
} from '@uw/contracts';
import { boundedCall, jsonOf, refusal, success, type Outcome } from '../outbound/bounded.ts';
import type { ServiceAccountKey } from './config.ts';
import { googleAccessToken, type CalendarDeps, type CalendarRefusal } from './service-token.ts';

const CALENDAR_API = 'https://www.googleapis.com/calendar/v3';
const PAGE_SIZE = '250';

export type CalendarOutcome<T> = Outcome<T, CalendarRefusal>;

export type CalendarEventDraft = {
  readonly summary: string;
  readonly description: string | null;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly timeZone: string;
  readonly attendees: readonly string[];
  readonly eventId?: string;
  readonly meetingPageId?: string;
};

type CalendarWatch = {
  readonly channelId: string;
  readonly address: string;
  readonly token: string;
  readonly expiresAt: Date | null;
};

export type CalendarChannel = {
  readonly channelId: string;
  readonly resourceId: string;
  readonly expiresAt: Date | null;
};

export type CalendarApi = {
  changes(
    calendarId: string,
    syncToken: string | null,
    pageToken: string | null,
  ): Promise<CalendarOutcome<GoogleEventsPage>>;
  insert(
    calendarId: string,
    draft: CalendarEventDraft,
  ): Promise<CalendarOutcome<GoogleCalendarEvent>>;
  event(calendarId: string, eventId: string): Promise<CalendarOutcome<GoogleCalendarEvent>>;
  watch(calendarId: string, watch: CalendarWatch): Promise<CalendarOutcome<CalendarChannel>>;
  stop(channel: Omit<CalendarChannel, 'expiresAt'>): Promise<CalendarOutcome<null>>;
};

const channelAnswer = z.object({
  id: z.string().min(1).max(200),
  resourceId: z.string().min(1).max(200),
  expiration: z
    .string()
    .regex(/^\d{1,16}$/)
    .optional(),
});

export function draftBody(draft: CalendarEventDraft): Record<string, unknown> {
  const at = (when: Date) => ({ dateTime: when.toISOString(), timeZone: draft.timeZone });
  return {
    summary: draft.summary,
    ...(draft.description === null ? {} : { description: draft.description }),
    start: at(draft.startsAt),
    end: at(draft.endsAt),
    attendees: draft.attendees.map((email) => ({ email })),
    ...(draft.eventId === undefined ? {} : { id: draft.eventId }),
    ...(draft.meetingPageId === undefined
      ? {}
      : { extendedProperties: { private: { uwMeetingPageId: draft.meetingPageId } } }),
  };
}

function statusRefusal(status: number): CalendarRefusal {
  if (status === 410) return 'token_expired';
  return status >= 500 || status === 429 ? 'unreachable' : 'refused';
}

function eventsUrl(calendarId: string, suffix = ''): string {
  return `${CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events${suffix}`;
}

function changesUrl(calendarId: string, syncToken: string | null, pageToken: string | null) {
  const query = new URLSearchParams({
    maxResults: PAGE_SIZE,
    singleEvents: 'true',
    showDeleted: 'true',
  });
  if (syncToken !== null) query.set('syncToken', syncToken);
  if (pageToken !== null) query.set('pageToken', pageToken);
  return `${eventsUrl(calendarId)}?${query.toString()}`;
}

type Request = { readonly url: string; readonly method: 'GET' | 'POST'; readonly body?: unknown };

function caller(key: ServiceAccountKey, deps: CalendarDeps) {
  let token: Promise<CalendarOutcome<string>> | null = null;
  const bearer = async (): Promise<CalendarOutcome<string>> => {
    token ??= googleAccessToken(key, deps);
    const outcome = await token;
    if (!outcome.ok) token = null;
    return outcome;
  };
  const exchange = <T>(request: Request, read: (answer: Response) => Promise<T | null>) =>
    boundedCall<T, CalendarRefusal>(
      async (signal) => {
        const issued = await bearer();
        if (!issued.ok) return issued;
        const answer = await deps.fetcher(request.url, {
          method: request.method,
          headers: {
            authorization: `Bearer ${issued.value}`,
            ...(request.body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
          signal,
        });
        if (!answer.ok) return refusal(statusRefusal(answer.status));
        const value = await read(answer);
        return value === null ? refusal('refused') : success(value);
      },
      deps.timers,
      'unreachable',
    );
  return {
    call: <S extends z.ZodType>(request: Request, schema: S) =>
      exchange(request, (answer) => jsonOf(answer, schema)),
    send: (request: Request) => exchange(request, async () => true as const),
  };
}

function channelOf(answer: z.infer<typeof channelAnswer>): CalendarChannel {
  const expiresAt = answer.expiration === undefined ? null : new Date(Number(answer.expiration));
  return { channelId: answer.id, resourceId: answer.resourceId, expiresAt };
}

function watchBody(watch: CalendarWatch): Record<string, unknown> {
  return {
    id: watch.channelId,
    type: 'web_hook',
    address: watch.address,
    token: watch.token,
    ...(watch.expiresAt === null ? {} : { expiration: String(watch.expiresAt.getTime()) }),
  };
}

export function calendarApi(key: ServiceAccountKey, deps: CalendarDeps): CalendarApi {
  const { call, send } = caller(key, deps);
  return {
    changes: async (calendarId, syncToken, pageToken) => {
      const url = changesUrl(calendarId, syncToken, pageToken);
      return call({ url, method: 'GET' }, googleEventsPageSchema);
    },
    insert: (calendarId, draft) =>
      call(
        { url: eventsUrl(calendarId), method: 'POST', body: draftBody(draft) },
        googleCalendarEventSchema,
      ),
    event: (calendarId, eventId) =>
      call(
        { url: eventsUrl(calendarId, `/${encodeURIComponent(eventId)}`), method: 'GET' },
        googleCalendarEventSchema,
      ),
    watch: async (calendarId, watch) => {
      const request = { url: eventsUrl(calendarId, '/watch'), method: 'POST' as const };
      const outcome = await call({ ...request, body: watchBody(watch) }, channelAnswer);
      return outcome.ok ? success(channelOf(outcome.value)) : outcome;
    },
    stop: async (channel) => {
      const body = { id: channel.channelId, resourceId: channel.resourceId };
      const outcome = await send({ url: `${CALENDAR_API}/channels/stop`, method: 'POST', body });
      return outcome.ok ? success(null) : outcome;
    },
  };
}
