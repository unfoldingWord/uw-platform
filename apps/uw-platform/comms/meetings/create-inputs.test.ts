import { describe, expect, it } from 'vitest';
import type { CommsCommandOf } from '@uw/contracts';
import { createDigestOf } from './create-inputs.ts';
import { meetingEventIdOf } from './joins.ts';

type CreateMeeting = CommsCommandOf<'create_meeting'>;

const command: CreateMeeting = {
  command: 'create_meeting',
  requestId: '00000000-0000-4000-8000-000000000001',
  pageId: '6F1C2A3B-4D5E-4F60-8A7B-9C0D1E2F3A4B',
  jdArea: '80-89',
  title: 'Review of Ruth',
  slug: 'meeting-2026-12-01-review',
  entityPageId: null,
  startsAt: '2026-12-01T14:00:00.000Z',
  endsAt: '2026-12-01T15:00:00.000Z',
  timeZone: 'America/New_York',
  attendeePersonIds: [
    '00000000-0000-4000-8000-0000000000a1',
    '00000000-0000-4000-8000-0000000000b2',
  ],
  guestEmails: ['Guest@Example.org', 'other@example.org'],
  calendarSourceId: '00000000-0000-4000-8000-0000000000c3',
};

describe('create_meeting request digest', () => {
  it('ignores the request id, the order of attendees and guests, and the case of guests', async () => {
    const digest = await createDigestOf(command);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    const reordered = await createDigestOf({
      ...command,
      requestId: '00000000-0000-4000-8000-000000000099',
      attendeePersonIds: [...command.attendeePersonIds].reverse(),
      guestEmails: ['OTHER@example.org', 'guest@example.org', 'guest@EXAMPLE.org'],
    });
    expect(reordered).toBe(digest);
    expect(await createDigestOf({ ...command, startsAt: '2026-12-01T09:00:00-05:00' })).toBe(
      digest,
    );
  });

  const changes: readonly (readonly [string, Partial<CreateMeeting>])[] = [
    ['jdArea', { jdArea: '70-79' }],
    ['title', { title: 'Review of Jonah' }],
    ['slug', { slug: 'meeting-2026-12-01-other' }],
    ['entityPageId', { entityPageId: '00000000-0000-4000-8000-0000000000d4' }],
    ['startsAt', { startsAt: '2026-12-01T13:00:00.000Z' }],
    ['endsAt', { endsAt: '2026-12-01T16:00:00.000Z' }],
    ['timeZone', { timeZone: 'Europe/London' }],
    ['attendeePersonIds', { attendeePersonIds: ['00000000-0000-4000-8000-0000000000a1'] }],
    ['guestEmails', { guestEmails: ['guest@example.org'] }],
    ['calendarSourceId', { calendarSourceId: null }],
  ];

  it.each(changes)('changes when %s changes', async (_field, change) => {
    expect(await createDigestOf({ ...command, ...change })).not.toBe(await createDigestOf(command));
  });
});

describe('the Google event id of a platform meeting', () => {
  it('is the page id without dashes, lowercased, inside the base32hex alphabet', () => {
    const id = meetingEventIdOf(command.pageId);
    expect(id).toBe('6f1c2a3b4d5e4f608a7b9c0d1e2f3a4b');
    expect(id).toMatch(/^[a-v0-9]{5,1024}$/);
  });
});
