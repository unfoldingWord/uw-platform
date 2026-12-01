import { describe, expect, it } from 'vitest';
import type { GoogleCalendarEvent } from '@uw/contracts';
import {
  attendeeResponseOf,
  entityDecision,
  mirroredEventOf,
  platformPageIdsOf,
  soleMatch,
  zoomMeetingIdOf,
} from './joins.ts';

const origin = 'https://platform.example.org';
const pageA = '00000000-0000-4000-8000-0000002540a1';
const pageB = '00000000-0000-4000-8000-0000002540b2';

function event(fields: Partial<GoogleCalendarEvent>): GoogleCalendarEvent {
  return {
    id: 'evt-1',
    status: 'confirmed',
    start: { dateTime: '2026-11-20T15:00:00Z', timeZone: 'Africa/Nairobi' },
    end: { dateTime: '2026-11-20T16:00:00Z' },
    ...fields,
  };
}

describe('the certain joins over a calendar event', () => {
  it('reads the zoom meeting id from conference data, then location, then description', () => {
    const conference = { entryPoints: [{ uri: 'https://us02web.zoom.us/j/81234567890?pwd=x' }] };
    expect(zoomMeetingIdOf(event({ conferenceData: conference }))).toBe('81234567890');
    expect(zoomMeetingIdOf(event({ location: 'https://zoom.us/j/912345678' }))).toBe('912345678');
    expect(zoomMeetingIdOf(event({ description: 'Join: zoom.us/j/1234567890' }))).toBe(
      '1234567890',
    );
    expect(zoomMeetingIdOf(event({ description: 'https://meet.example.org/j/123456789' }))).toBe(
      null,
    );
  });

  it('finds platform page links on the app origin only, once each', () => {
    const text = [
      `Agenda: ${origin}/pages/${pageA}`,
      `again ${origin}/pages/${pageA}#notes and ${origin}/pages/${pageB}`,
      `elsewhere https://other.example.org/pages/${pageB.replace('b2', 'c3')}`,
    ].join('\n');
    expect(platformPageIdsOf(text, origin)).toEqual([pageA, pageB]);
    expect(platformPageIdsOf(text, null)).toEqual([]);
  });
});

describe('mirroring a calendar event', () => {
  it('mirrors a timed event with its zone, zoom id and page links, and never a private one', () => {
    const mirrored = mirroredEventOf(
      event({
        summary: 'Weekly sync',
        description: `See ${origin}/pages/${pageA}`,
        location: 'https://zoom.us/j/81234567890',
        organizer: { email: 'Ana@UnfoldingWord.org' },
        recurringEventId: 'series-1',
      }),
      origin,
    );
    expect(mirrored).toMatchObject({
      eventId: 'evt-1',
      summary: 'Weekly sync',
      startsAt: new Date('2026-11-20T15:00:00.000Z'),
      endsAt: new Date('2026-11-20T16:00:00.000Z'),
      allDay: false,
      timeZone: 'Africa/Nairobi',
      zoomMeetingId: '81234567890',
      platformPageIds: [pageA],
      organizerEmail: 'ana@unfoldingword.org',
      recurringEventId: 'series-1',
    });
    expect(mirroredEventOf(event({ visibility: 'private' }), origin)).toBeNull();
    expect(mirroredEventOf(event({ start: {} }), origin)).toBeNull();
  });

  it('mirrors an all-day event from its dates', () => {
    const allDay = event({ start: { date: '2026-11-20' }, end: { date: '2026-11-21' } });
    expect(mirroredEventOf(allDay, origin)).toMatchObject({
      allDay: true,
      startsAt: new Date('2026-11-20T00:00:00.000Z'),
      endsAt: new Date('2026-11-21T00:00:00.000Z'),
    });
  });

  it('maps Google attendee responses onto the closed set', () => {
    expect(attendeeResponseOf('needsAction')).toBe('needs_action');
    expect(attendeeResponseOf('accepted')).toBe('accepted');
    expect(attendeeResponseOf(undefined)).toBe('needs_action');
    expect(attendeeResponseOf('maybe')).toBe('needs_action');
  });
});

describe('choosing a join', () => {
  const at = new Date('2026-11-20T15:00:00.000Z');
  const near = { id: 'near', startsAt: new Date('2026-11-20T16:30:00.000Z') };
  const far = { id: 'far', startsAt: new Date('2026-11-20T17:30:00.000Z') };
  const before = { id: 'before', startsAt: new Date('2026-11-20T13:10:00.000Z') };

  it('takes the one candidate within two hours and nothing when two or none match', () => {
    expect(soleMatch([near, far], at)?.id).toBe('near');
    expect(soleMatch([near, before], at)).toBeNull();
    expect(soleMatch([far], at)).toBeNull();
  });

  it('prefers an agenda link, then the series, then the calendar default', () => {
    const offers = [
      { join: 'calendar_source', entityPageId: pageB },
      { join: 'series', entityPageId: pageB },
      { join: 'agenda_link', entityPageId: pageA },
    ] as const;
    expect(entityDecision({ join: 'none', entityPageId: null }, offers)).toEqual({
      join: 'agenda_link',
      entityPageId: pageA,
    });
    expect(entityDecision({ join: 'none', entityPageId: null }, offers.slice(0, 2))).toEqual({
      join: 'series',
      entityPageId: pageB,
    });
  });

  it('never replaces an entity a person set, nor writes what is already there', () => {
    const offer = [{ join: 'agenda_link', entityPageId: pageA }] as const;
    expect(entityDecision({ join: 'person', entityPageId: pageB }, offer)).toBeNull();
    expect(entityDecision({ join: 'created', entityPageId: pageB }, offer)).toBeNull();
    expect(entityDecision({ join: 'assisted', entityPageId: pageB }, offer)).toBeNull();
    expect(entityDecision({ join: 'agenda_link', entityPageId: pageA }, offer)).toBeNull();
    expect(entityDecision({ join: 'none', entityPageId: null }, [])).toBeNull();
    const weaker = [{ join: 'calendar_source', entityPageId: pageB }] as const;
    expect(entityDecision({ join: 'agenda_link', entityPageId: pageA }, weaker)).toBeNull();
  });
});
