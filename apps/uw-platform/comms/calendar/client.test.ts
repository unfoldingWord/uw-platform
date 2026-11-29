import { decodeProtectedHeader } from 'jose';
import { describe, expect, it } from 'vitest';
import {
  calendarId,
  calendarWorld,
  describeCalendarContract,
  meetingDraft,
} from '../testing/calendar-contract.ts';
import { fakeGoogleApi, googleKeyFixture } from '../testing/fake-google-api.ts';
import { calendarApi } from './client.ts';
import { CALENDAR_SCOPE, serviceAssertion } from './service-token.ts';

const at = new Date('2026-11-29T12:00:00.000Z');

async function opened() {
  const api = await fakeGoogleApi(calendarWorld, () => at);
  const { serviceAccount } = await googleKeyFixture();
  const calendar = calendarApi(serviceAccount, {
    fetcher: api.fetcher,
    timers: api.timers,
    now: () => at,
  });
  return { api, calendar };
}

describeCalendarContract('the Google Calendar API client', async () => {
  const { api, calendar } = await opened();
  return { calendar, failNext: api.failNext, expireSyncTokens: api.expireSyncTokens };
});

describe('the Google Calendar API client', () => {
  it('service token is an RS256 JWT with the calendar scope only', async () => {
    const { serviceAccount } = await googleKeyFixture();
    const jwt = await serviceAssertion(serviceAccount, at);
    expect(jwt === null ? null : decodeProtectedHeader(jwt)).toEqual({ alg: 'RS256', typ: 'JWT' });
    const { api, calendar } = await opened();
    await calendar.changes(calendarId, null, null);
    expect(api.assertions).toEqual([
      {
        iss: serviceAccount.clientEmail,
        scope: CALENDAR_SCOPE,
        aud: 'https://oauth2.googleapis.com/token',
        iat: at.getTime() / 1000,
        exp: at.getTime() / 1000 + 3600,
      },
    ]);
    expect(CALENDAR_SCOPE).toBe('https://www.googleapis.com/auth/calendar');
  });

  it('lists every instance, deleted ones included, with the same query on every page', async () => {
    const { api, calendar } = await opened();
    await calendar.changes(calendarId, null, null);
    await calendar.changes(calendarId, 'sync-1-3', 'page-2');
    const [, first, second] = api.calls;
    expect(Object.fromEntries(first?.url.searchParams ?? [])).toEqual({
      maxResults: '250',
      singleEvents: 'true',
      showDeleted: 'true',
    });
    expect(Object.fromEntries(second?.url.searchParams ?? [])).toEqual({
      maxResults: '250',
      singleEvents: 'true',
      showDeleted: 'true',
      syncToken: 'sync-1-3',
      pageToken: 'page-2',
    });
    expect(second?.authorization).toBe('Bearer fake-google-token-1');
  });
});

describe('the Google Calendar API client writes', () => {
  it('sends the meeting times with their zone and the attendees by email', async () => {
    const { api, calendar } = await opened();
    await calendar.insert(calendarId, meetingDraft);
    const insert = api.calls.find((call) => call.method === 'POST' && call.body.startsWith('{'));
    expect(JSON.parse(insert?.body ?? '{}')).toEqual({
      summary: 'Review of Ruth',
      description: 'Agenda on the platform',
      start: { dateTime: '2026-12-01T14:00:00.000Z', timeZone: 'America/New_York' },
      end: { dateTime: '2026-12-01T15:00:00.000Z', timeZone: 'America/New_York' },
      attendees: [{ email: 'ana@unfoldingword.org' }, { email: 'ben@unfoldingword.org' }],
    });
  });

  it('opens a web_hook channel carrying the channel token and expiry in milliseconds', async () => {
    const { api, calendar } = await opened();
    await calendar.watch(calendarId, {
      channelId: 'chan-1',
      address: 'https://ingest.example.org/webhooks/google_calendar',
      token: 'fixture-channel-token',
      expiresAt: new Date('2026-12-08T00:00:00.000Z'),
    });
    const watch = api.calls.find((call) => call.url.pathname.endsWith('/events/watch'));
    expect(JSON.parse(watch?.body ?? '{}')).toEqual({
      id: 'chan-1',
      type: 'web_hook',
      address: 'https://ingest.example.org/webhooks/google_calendar',
      token: 'fixture-channel-token',
      expiration: String(Date.parse('2026-12-08T00:00:00.000Z')),
    });
  });

  it('answers refused when the service account key is not a PKCS8 key', async () => {
    const api = await fakeGoogleApi(calendarWorld, () => at);
    const calendar = calendarApi(
      { clientEmail: 'x@example.org', privateKey: 'not a key' },
      { fetcher: api.fetcher, timers: api.timers, now: () => at },
    );
    expect(await calendar.changes(calendarId, null, null)).toEqual({
      ok: false,
      reason: 'refused',
    });
    expect(api.calls).toEqual([]);
  });
});

describe('the Google Calendar API client reconciles a meeting event', () => {
  it('sends the client event id and the meeting page as a private property, and reads one event by its encoded id', async () => {
    const { api, calendar } = await opened();
    const pageId = '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b';
    const eventId = '6f1c2a3b4d5e4f608a7b9c0d1e2f3a4b';
    await calendar.insert(calendarId, { ...meetingDraft, eventId, meetingPageId: pageId });
    const insert = api.calls.find((call) => call.method === 'POST' && call.body.startsWith('{'));
    expect(JSON.parse(insert?.body ?? '{}')).toMatchObject({
      id: eventId,
      extendedProperties: { private: { uwMeetingPageId: pageId } },
    });
    const found = await calendar.event(calendarId, eventId);
    expect(found.ok && found.value.id).toBe(eventId);
    const read = api.calls.at(-1);
    expect([read?.method, read?.url.href]).toEqual([
      'GET',
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${eventId}`,
    ]);
  });
});
