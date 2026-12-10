import { describe, expect, it, vi } from 'vitest';
import {
  formatDate,
  formatDuration,
  formatInstant,
  formatLocalInstant,
  knownTimeZone,
  formatMonth,
  isoDateSchema,
  parseDate,
  yearsAfter,
  zonedDateOf,
  zonedInstant,
  formatZonedMinute,
  daysAfterDate,
  weekdayOfDate,
  zonedClockInstant,
} from './dates.ts';

describe('formatDate', () => {
  it('renders the UTC calendar date as an ISO 8601 date', () => {
    expect(formatDate(new Date(Date.UTC(2026, 2, 3, 23, 59)))).toBe('2026-03-03');
  });

  it('pads single-digit months and days', () => {
    expect(formatDate(new Date(Date.UTC(2026, 0, 9)))).toBe('2026-01-09');
  });

  it('refuses an invalid instant', () => {
    expect(() => formatDate(new Date(Number.NaN))).toThrow(RangeError);
  });

  it('refuses a year that does not fit four digits', () => {
    expect(() => formatDate(new Date(Date.UTC(10000, 0, 1)))).toThrow(RangeError);
  });
});

describe('parseDate', () => {
  it('reads an ISO 8601 date as midnight UTC', () => {
    expect(parseDate('2026-03-03').toISOString()).toBe('2026-03-03T00:00:00.000Z');
  });

  it('round-trips through formatDate', () => {
    expect(formatDate(parseDate('2024-02-29'))).toBe('2024-02-29');
  });

  it.each([
    '03/03/2026',
    '12/31/2026',
    '2026-3-3',
    'March 3, 2026',
    '2026-03-03T00:00:00Z',
    '',
    ' 2026-03-03',
  ])('rejects %j', (text) => {
    expect(() => parseDate(text)).toThrow(RangeError);
  });

  it.each(['2026-02-29', '2026-13-01', '2026-04-31', '2026-00-10'])(
    'rejects the impossible date %j',
    (text) => {
      expect(() => parseDate(text)).toThrow(RangeError);
    },
  );
});

describe('isoDateSchema', () => {
  it('accepts an ISO calendar date', () => {
    expect(isoDateSchema.safeParse('2026-03-03').success).toBe(true);
  });

  it.each(['2026-3-3', '03/03/2026', 'March 3, 2026'])('rejects %j', (text) => {
    expect(isoDateSchema.safeParse(text).success).toBe(false);
  });
});

describe('formatInstant', () => {
  it('formatInstant writes the date, the UTC hour and minute, and UTC', () => {
    expect(formatInstant(new Date('2026-10-03T07:05:59.999Z'))).toBe('2026-10-03 07:05 UTC');
    expect(formatInstant(new Date('2026-12-31T23:59:00.000+05:00'))).toBe('2026-12-31 18:59 UTC');
  });
});

describe('formatLocalInstant', () => {
  const now = new Date('2026-12-09T20:00:00.000Z');

  it('writes only the hour and minute when the instant falls on the same local day as now', () => {
    const at = new Date('2026-12-09T20:16:59.000Z');
    expect(formatLocalInstant(at, { now, timeZone: 'America/New_York' })).toBe('3:16 PM');
  });

  it('adds the local date when the instant falls on another local day', () => {
    const at = new Date('2026-12-09T03:05:00.000Z');
    expect(formatLocalInstant(at, { now, timeZone: 'America/Chicago' })).toBe('2026-12-08 9:05 PM');
  });

  it('judges the day in the zone, not in UTC', () => {
    const at = new Date('2026-12-10T01:00:00.000Z');
    const later = new Date('2026-12-10T02:00:00.000Z');
    expect(formatLocalInstant(at, { now: later, timeZone: 'America/Chicago' })).toBe('7:00 PM');
    expect(formatLocalInstant(at, { now: later, timeZone: 'Asia/Tokyo' })).toBe('10:00 AM');
  });

  it('writes noon and the minutes after midnight on the twelve-hour clock', () => {
    const noon = new Date('2026-12-09T12:00:00.000Z');
    const night = new Date('2026-12-09T00:05:00.000Z');
    expect(formatLocalInstant(noon, { now, timeZone: 'UTC' })).toBe('12:00 PM');
    expect(formatLocalInstant(night, { now, timeZone: 'UTC' })).toBe('12:05 AM');
  });

  it('separates the time from AM or PM with a plain space', () => {
    const shown = formatLocalInstant(now, { now, timeZone: 'Europe/Berlin' });
    expect(shown).toBe('9:00 PM');
    expect(shown).not.toMatch(/[\u00a0\u202f]/);
  });

  it('uses the system time zone when none is given', () => {
    vi.stubEnv('TZ', 'Asia/Tokyo');
    try {
      const at = new Date('2026-12-09T08:30:00.000Z');
      expect(formatLocalInstant(at, { now: at })).toBe('5:30 PM');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('refuses an instant that is not a valid date', () => {
    expect(() => formatLocalInstant(new Date(Number.NaN), { now })).toThrow(RangeError);
  });
});

describe('formatDuration', () => {
  it('formatDuration writes minutes, hours and days', () => {
    const minute = 60_000;
    expect(formatDuration(45 * minute + 59_000)).toBe('45 min');
    expect(formatDuration(0)).toBe('0 min');
    expect(formatDuration(-5 * minute)).toBe('0 min');
    expect(formatDuration(192 * minute)).toBe('3 h 12 min');
    expect(formatDuration(60 * minute)).toBe('1 h 0 min');
    expect(formatDuration((2 * 24 + 4) * 60 * minute + 30 * minute)).toBe('2 d 4 h');
  });
});

describe('#206 formatMonth names a calendar month', () => {
  it('names the month and year of a calendar month', () => {
    expect(formatMonth('2026-10')).toBe('October 2026');
    expect(() => formatMonth('2026-13')).toThrow(RangeError);
  });
});

describe('knownTimeZone accepts only an IANA time zone', () => {
  it.each(['UTC', 'Etc/UTC', 'GMT', 'Africa/Nairobi', 'America/Chicago', 'US/Eastern'])(
    'accepts %s',
    (name) => {
      expect(knownTimeZone(name)).toBe(true);
    },
  );

  it.each(['Mars/Olympus', 'not a zone', ''])('refuses %j', (name) => {
    expect(knownTimeZone(name)).toBe(false);
  });

  it.each([
    '+01:00',
    '-0500',
    '+01',
    '\u221201:00',
    'UTC+1',
    'GMT+2',
    'utc-03:30',
    'Etc/GMT+2',
    'Etc/GMT-14',
  ])('refuses the fixed offset %j, which keeps no daylight saving', (name) => {
    expect(knownTimeZone(name)).toBe(false);
  });
});

describe('PA-5 yearsAfter moves an instant by whole calendar years in UTC', () => {
  it('keeps the month, day and time', () => {
    expect(yearsAfter(new Date('2026-11-26T09:30:00.000Z'), 2)).toEqual(
      new Date('2028-11-26T09:30:00.000Z'),
    );
  });

  it('lands a leap day on the last day of February in a common year', () => {
    expect(yearsAfter(new Date('2028-02-29T12:00:00.000Z'), 1)).toEqual(
      new Date('2029-02-28T12:00:00.000Z'),
    );
  });
});

describe('PA-8 the person timezone helpers read wall time through the zone', () => {
  it('names the local date of an instant in a zone', () => {
    const late = new Date('2026-11-26T23:30:00.000Z');
    expect(zonedDateOf(late, 'Europe/Berlin')).toBe('2026-11-27');
    expect(zonedDateOf(late, 'America/Los_Angeles')).toBe('2026-11-26');
    expect(zonedDateOf(late, 'UTC')).toBe('2026-11-26');
  });

  it('finds the instant of a local wall time, across a daylight saving change', () => {
    expect(zonedInstant('2026-11-27', 0, 'Europe/Berlin')).toEqual(
      new Date('2026-11-26T23:00:00.000Z'),
    );
    expect(zonedInstant('2026-07-01', 9 * 60, 'Europe/Berlin')).toEqual(
      new Date('2026-07-01T07:00:00.000Z'),
    );
    expect(zonedInstant('2026-03-29', 12 * 60, 'Europe/Berlin')).toEqual(
      new Date('2026-03-29T10:00:00.000Z'),
    );
    expect(zonedInstant('2026-11-26', 0, 'America/Los_Angeles')).toEqual(
      new Date('2026-11-26T08:00:00.000Z'),
    );
  });

  it('formats an instant as local date and minute in the zone', () => {
    const at = new Date('2026-11-26T08:05:00.000Z');
    expect(formatZonedMinute(at, 'Europe/Berlin')).toBe('2026-11-26 09:05');
    expect(formatZonedMinute(at, 'Asia/Kolkata')).toBe('2026-11-26 13:35');
  });

  it('falls back to UTC for a zone it does not know', () => {
    const at = new Date('2026-11-26T08:05:00.000Z');
    expect(formatZonedMinute(at, 'Mars/Olympus')).toBe('2026-11-26 08:05');
    expect(zonedInstant('2026-11-26', 60, 'Mars/Olympus')).toEqual(
      new Date('2026-11-26T01:00:00.000Z'),
    );
  });

  it('steps a date by whole days and names its weekday', () => {
    expect(daysAfterDate('2026-12-31', 1)).toBe('2027-01-01');
    expect(weekdayOfDate('2026-11-28')).toBe(6);
  });
});

describe('#254 zonedClockInstant reads a wall-clock time in a named zone', () => {
  it('zonedClockInstant turns a date, a time and a zone into the instant, across daylight saving', () => {
    expect(zonedClockInstant('2026-12-01', '14:00', 'America/New_York')?.toISOString()).toBe(
      '2026-12-01T19:00:00.000Z',
    );
    expect(zonedClockInstant('2026-07-01', '14:00', 'America/New_York')?.toISOString()).toBe(
      '2026-07-01T18:00:00.000Z',
    );
    expect(zonedClockInstant('2026-12-01', '09:30', 'UTC')?.toISOString()).toBe(
      '2026-12-01T09:30:00.000Z',
    );
  });

  it('zonedClockInstant answers null for an unknown zone, a bad time or a bad date', () => {
    expect(zonedClockInstant('2026-12-01', '14:00', 'Mars/Olympus')).toBeNull();
    expect(zonedClockInstant('2026-12-01', '24:00', 'UTC')).toBeNull();
    expect(zonedClockInstant('2026-12-1', '14:00', 'UTC')).toBeNull();
  });
});
