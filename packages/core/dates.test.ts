import { describe, expect, it } from 'vitest';
import {
  formatDate,
  formatDuration,
  formatInstant,
  formatMonth,
  isoDateSchema,
  parseDate,
  zonedInstant,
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

describe('#254 zonedInstant reads a wall-clock time in a named zone', () => {
  it('zonedInstant turns a date, a time and a zone into the instant, across daylight saving', () => {
    expect(zonedInstant('2026-12-01', '14:00', 'America/New_York')?.toISOString()).toBe(
      '2026-12-01T19:00:00.000Z',
    );
    expect(zonedInstant('2026-07-01', '14:00', 'America/New_York')?.toISOString()).toBe(
      '2026-07-01T18:00:00.000Z',
    );
    expect(zonedInstant('2026-12-01', '09:30', 'UTC')?.toISOString()).toBe(
      '2026-12-01T09:30:00.000Z',
    );
  });

  it('zonedInstant answers null for an unknown zone, a bad time or a bad date', () => {
    expect(zonedInstant('2026-12-01', '14:00', 'Mars/Olympus')).toBeNull();
    expect(zonedInstant('2026-12-01', '24:00', 'UTC')).toBeNull();
    expect(zonedInstant('2026-12-1', '14:00', 'UTC')).toBeNull();
  });
});
