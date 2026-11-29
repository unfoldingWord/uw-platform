import { z } from 'zod';

export const isoDateSchema = z.iso.date().brand<'IsoDate'>();

export type IsoDate = z.infer<typeof isoDateSchema>;

const LARGEST_FOUR_DIGIT_YEAR = 9999;

export function formatDate(instant: Date): IsoDate {
  const year = instant.getUTCFullYear();
  if (Number.isNaN(year) || year < 0 || year > LARGEST_FOUR_DIGIT_YEAR) {
    throw new RangeError('formatDate needs a valid instant with a four-digit year');
  }
  return isoDateSchema.parse(instant.toISOString().slice(0, 10));
}

export function parseDate(text: string): Date {
  const parsed = isoDateSchema.safeParse(text);
  if (!parsed.success) {
    throw new RangeError(
      `parseDate accepts only an ISO calendar date such as 2026-01-31, got ${JSON.stringify(text)}`,
    );
  }
  return new Date(`${parsed.data}T00:00:00.000Z`);
}

const MINUTE_MS = 60_000;
const HOUR_MINUTES = 60;
const DAY_HOURS = 24;

function twoDigits(value: number): string {
  return String(value).padStart(2, '0');
}

export function formatInstant(instant: Date): string {
  const time = `${twoDigits(instant.getUTCHours())}:${twoDigits(instant.getUTCMinutes())}`;
  return `${formatDate(instant)} ${time} UTC`;
}

export function formatDuration(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / MINUTE_MS));
  const hours = Math.floor(minutes / HOUR_MINUTES);
  if (hours === 0) return `${minutes} min`;
  const days = Math.floor(hours / DAY_HOURS);
  if (days === 0) return `${hours} h ${minutes % HOUR_MINUTES} min`;
  return `${days} d ${hours % DAY_HOURS} h`;
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export function formatMonth(month: string): string {
  const first = parseDate(`${month}-01`);
  return `${MONTH_NAMES[first.getUTCMonth()] ?? ''} ${first.getUTCFullYear()}`;
}

const WALL_TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const HOUR_MS = 3_600_000;

function zoneOffsetMs(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((each) => each.type === type)?.value);
  const wall = Date.UTC(
    part('year'),
    part('month') - 1,
    part('day'),
    part('hour'),
    part('minute'),
    part('second'),
  );
  return wall - instant.getTime();
}

export function zonedInstant(date: string, time: string, timeZone: string): Date | null {
  const day = isoDateSchema.safeParse(date);
  const clock = WALL_TIME.exec(time);
  if (!day.success || clock === null) return null;
  const wall =
    parseDate(day.data).getTime() + Number(clock[1]) * HOUR_MS + Number(clock[2]) * MINUTE_MS;
  try {
    const first = wall - zoneOffsetMs(new Date(wall), timeZone);
    const instant = new Date(wall - zoneOffsetMs(new Date(first), timeZone));
    return Number.isNaN(instant.getTime()) ? null : instant;
  } catch {
    return null;
  }
}
