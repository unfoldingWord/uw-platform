import { describe, expect, it } from 'vitest';
import type { GoogleCalendarEvent } from '@uw/contracts';
import type { CalendarApi, CalendarEventDraft } from '../calendar/client.ts';

export type CalendarWorld = {
  readonly pageSize: number;
  readonly calendars: readonly {
    readonly calendarId: string;
    readonly events: readonly GoogleCalendarEvent[];
  }[];
};

export type CalendarFailure = 'unreachable' | 'garbage' | 'stall' | 'lost';

export type CalendarSubject = {
  readonly calendar: CalendarApi;
  failNext(failure: CalendarFailure): void;
  expireSyncTokens(): void;
};

export const calendarId = 'translation-team@group.calendar.google.com';

function seeded(id: string, summary: string): GoogleCalendarEvent {
  return {
    id,
    status: 'confirmed',
    summary,
    start: { dateTime: '2026-11-20T15:00:00Z' },
    end: { dateTime: '2026-11-20T16:00:00Z' },
  };
}

export const calendarWorld: CalendarWorld = {
  pageSize: 2,
  calendars: [
    {
      calendarId,
      events: [
        seeded('evt-a', 'Weekly sync'),
        seeded('evt-b', 'Checking session'),
        seeded('evt-c', 'Planning'),
      ],
    },
  ],
};

export const meetingDraft: CalendarEventDraft = {
  summary: 'Review of Ruth',
  description: 'Agenda on the platform',
  startsAt: new Date('2026-12-01T14:00:00.000Z'),
  endsAt: new Date('2026-12-01T15:00:00.000Z'),
  timeZone: 'America/New_York',
  attendees: ['ana@unfoldingword.org', 'ben@unfoldingword.org'],
};

async function fullSync(calendar: CalendarApi): Promise<{ ids: string[]; syncToken: string }> {
  const first = await calendar.changes(calendarId, null, null);
  if (!first.ok) throw new Error(`refused: ${first.reason}`);
  const ids = first.value.items.map((event) => event.id);
  const pageToken = first.value.nextPageToken ?? null;
  expect(first.value.nextSyncToken).toBeUndefined();
  const second = await calendar.changes(calendarId, null, pageToken);
  if (!second.ok) throw new Error(`refused: ${second.reason}`);
  return {
    ids: [...ids, ...second.value.items.map((event) => event.id)],
    syncToken: second.value.nextSyncToken ?? '',
  };
}

function syncing(open: () => Promise<CalendarSubject>): void {
  it('calendar changes pages with syncToken and reports token_expired on 410', async () => {
    const subject = await open();
    const { ids, syncToken } = await fullSync(subject.calendar);
    expect(ids).toEqual(['evt-a', 'evt-b', 'evt-c']);
    expect(syncToken.length).toBeGreaterThan(0);
    const quiet = await subject.calendar.changes(calendarId, syncToken, null);
    expect(quiet.ok && quiet.value.items).toEqual([]);
    subject.expireSyncTokens();
    expect(await subject.calendar.changes(calendarId, syncToken, null)).toEqual({
      ok: false,
      reason: 'token_expired',
    });
  });

  it('inserts an event that the next incremental sync returns', async () => {
    const { calendar } = await open();
    const { syncToken } = await fullSync(calendar);
    const inserted = await calendar.insert(calendarId, meetingDraft);
    if (!inserted.ok) throw new Error(`refused: ${inserted.reason}`);
    expect(inserted.value.summary).toBe('Review of Ruth');
    expect(inserted.value.start?.timeZone).toBe('America/New_York');
    expect(inserted.value.attendees?.map((attendee) => attendee.email)).toEqual(
      meetingDraft.attendees,
    );
    const changed = await calendar.changes(calendarId, syncToken, null);
    expect(changed.ok && changed.value.items.map((event) => event.id)).toEqual([inserted.value.id]);
  });

  it('answers refused for a calendar the service account cannot see', async () => {
    const { calendar } = await open();
    expect(await calendar.changes('someone-else@example.org', null, null)).toEqual({
      ok: false,
      reason: 'refused',
    });
  });
}

function watching(open: () => Promise<CalendarSubject>): void {
  it('watches a calendar and stops the channel it opened', async () => {
    const { calendar } = await open();
    const expiresAt = new Date('2026-12-08T00:00:00.000Z');
    const watched = await calendar.watch(calendarId, {
      channelId: '00000000-0000-4000-8000-0000000254a1',
      address: 'https://ingest.example.org/webhooks/google_calendar',
      token: 'fixture-channel-token',
      expiresAt,
    });
    if (!watched.ok) throw new Error(`refused: ${watched.reason}`);
    expect(watched.value.channelId).toBe('00000000-0000-4000-8000-0000000254a1');
    expect(watched.value.resourceId.length).toBeGreaterThan(0);
    expect(watched.value.expiresAt?.toISOString()).toBe(expiresAt.toISOString());
    expect(await calendar.stop(watched.value)).toEqual({ ok: true, value: null });
    expect(await calendar.stop(watched.value)).toEqual({ ok: false, reason: 'refused' });
  });
}

const lostPageId = '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b';
const lostEventId = '6f1c2a3b4d5e4f608a7b9c0d1e2f3a4b';

function reconciling(open: () => Promise<CalendarSubject>): void {
  it('an insert whose answer is lost is found by its id and is never inserted twice', async () => {
    const subject = await open();
    const draft = { ...meetingDraft, eventId: lostEventId, meetingPageId: lostPageId };
    subject.failNext('lost');
    expect(await subject.calendar.insert(calendarId, draft)).toEqual({
      ok: false,
      reason: 'unreachable',
    });
    const found = await subject.calendar.event(calendarId, lostEventId);
    if (!found.ok) throw new Error(`refused: ${found.reason}`);
    expect([found.value.id, found.value.extendedProperties?.private]).toEqual([
      lostEventId,
      { uwMeetingPageId: lostPageId },
    ]);
    expect(await subject.calendar.insert(calendarId, draft)).toEqual({
      ok: false,
      reason: 'refused',
    });
    const { ids } = await fullSync(subject.calendar);
    expect(ids.filter((id) => id === lostEventId)).toEqual([lostEventId]);
    expect(await subject.calendar.event(calendarId, 'evtmissing0')).toEqual({
      ok: false,
      reason: 'refused',
    });
  });
}

function failing(open: () => Promise<CalendarSubject>): void {
  it.each([
    ['unreachable', 'unreachable'],
    ['stall', 'unreachable'],
    ['garbage', 'refused'],
  ] as const)(
    'every client returns a closed refusal, never throws, on %s',
    async (failure, reason) => {
      const subject = await open();
      const refused = { ok: false, reason };
      subject.failNext(failure);
      expect(await subject.calendar.changes(calendarId, null, null)).toEqual(refused);
      subject.failNext(failure);
      expect(await subject.calendar.insert(calendarId, meetingDraft)).toEqual(refused);
      subject.failNext(failure);
      const channel = { channelId: 'c', address: 'https://x.example.org/h', token: 't' };
      expect(await subject.calendar.watch(calendarId, { ...channel, expiresAt: null })).toEqual(
        refused,
      );
    },
  );
}

export function describeCalendarContract(
  adapter: string,
  open: () => Promise<CalendarSubject>,
): void {
  describe(`CM-11 calendar contract on ${adapter}`, () => {
    syncing(open);
    watching(open);
    reconciling(open);
    failing(open);
  });
}
