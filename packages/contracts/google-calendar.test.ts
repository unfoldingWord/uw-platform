import { describe, expect, it } from 'vitest';
import { googleCalendarNotificationSchema, googleEventsPageSchema } from './google-calendar.ts';

const event = {
  id: 'evt1',
  status: 'confirmed',
  summary: 'Weekly sync',
  start: { dateTime: '2026-11-20T15:00:00Z', timeZone: 'UTC' },
  end: { dateTime: '2026-11-20T15:30:00Z', timeZone: 'UTC' },
  attendees: [{ email: 'ana@example.org', responseStatus: 'accepted' }],
  extendedProperties: { private: { uwMeetingPageId: '00000000-0000-4000-8000-000000254001' } },
};

describe('CM-8 a Google Calendar push and its events page', () => {
  it('CM-8 google-calendar notification parses from header values', () => {
    const notice = {
      channelId: 'ch-1',
      resourceId: 'res-1',
      resourceState: 'exists',
      messageNumber: '42',
    };
    expect(googleCalendarNotificationSchema.parse(notice)).toEqual(notice);
    expect(googleCalendarNotificationSchema.safeParse({ ...notice, token: 'x' }).success).toBe(
      false,
    );
    expect(
      googleCalendarNotificationSchema.safeParse({ ...notice, resourceState: 'changed' }).success,
    ).toBe(false);
  });

  it('CM-8 google-calendar events page parses and strips unknown keys', () => {
    const page = {
      kind: 'calendar#events',
      nextSyncToken: 'sync-1',
      items: [{ ...event, creator: { email: 'x@example.org' }, hangoutLink: 'https://meet' }],
    };
    expect(googleEventsPageSchema.parse(page)).toEqual({ nextSyncToken: 'sync-1', items: [event] });
  });

  it('CM-8 refuses an event with an unknown status', () => {
    expect(
      googleEventsPageSchema.safeParse({ items: [{ ...event, status: 'gone' }] }).success,
    ).toBe(false);
  });
});
