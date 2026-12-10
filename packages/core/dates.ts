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

export type LocalClock = { readonly now: Date; readonly timeZone?: string };

type LocalParts = { readonly day: string; readonly time: string };

function localParts(instant: Date, timeZone: string | undefined): LocalParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    ...(timeZone === undefined ? {} : { timeZone }),
    hourCycle: 'h12',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: 'numeric',
    minute: '2-digit',
  }).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((each) => each.type === type)?.value ?? '';
  return {
    day: `${part('year')}-${part('month')}-${part('day')}`,
    time: `${part('hour')}:${part('minute')} ${part('dayPeriod')}`,
  };
}

export function formatLocalInstant(instant: Date, clock: LocalClock): string {
  if (Number.isNaN(instant.getTime())) {
    throw new RangeError('formatLocalInstant needs a valid instant');
  }
  const shown = localParts(instant, clock.timeZone);
  const today = localParts(clock.now, clock.timeZone);
  return shown.day === today.day ? shown.time : `${shown.day} ${shown.time}`;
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

export function yearsAfter(instant: Date, years: number): Date {
  const moved = new Date(instant.getTime());
  moved.setUTCFullYear(instant.getUTCFullYear() + years);
  if (moved.getUTCMonth() !== instant.getUTCMonth()) moved.setUTCDate(0);
  return moved;
}

const FIXED_OFFSET_ZONE = /^(?:[+\-\u2212]|(?:etc\/)?(?:gmt|utc)[+\-\u2212])/i;

function fixedOffset(name: string): boolean {
  return FIXED_OFFSET_ZONE.test(name.trim());
}

export function knownTimeZone(name: string): boolean {
  if (fixedOffset(name)) return false;
  try {
    const resolved = new Intl.DateTimeFormat('en', { timeZone: name }).resolvedOptions().timeZone;
    return resolved !== '' && !fixedOffset(resolved);
  } catch {
    return false;
  }
}

type WallTime = {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
};

const DAY_MS = DAY_HOURS * HOUR_MINUTES * MINUTE_MS;

function zoneOrUtc(timeZone: string): string {
  return knownTimeZone(timeZone) ? timeZone : 'UTC';
}

function wallTimeOf(instant: Date, timeZone: string): WallTime {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zoneOrUtc(timeZone),
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((each) => each.type === type)?.value ?? '0');
  return {
    year: part('year'),
    month: part('month'),
    day: part('day'),
    hour: part('hour') % DAY_HOURS,
    minute: part('minute'),
  };
}

function offsetMs(instant: Date, timeZone: string): number {
  const wall = wallTimeOf(instant, timeZone);
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);
  const truncated = Math.floor(instant.getTime() / MINUTE_MS) * MINUTE_MS;
  return asUtc - truncated;
}

export function zonedDateOf(instant: Date, timeZone: string): IsoDate {
  const wall = wallTimeOf(instant, timeZone);
  return formatDate(new Date(Date.UTC(wall.year, wall.month - 1, wall.day)));
}

export function zonedInstant(day: string, minuteOfDay: number, timeZone: string): Date {
  const guess = parseDate(day).getTime() + minuteOfDay * MINUTE_MS;
  const first = guess - offsetMs(new Date(guess), timeZone);
  return new Date(guess - offsetMs(new Date(first), timeZone));
}

export function formatZonedMinute(instant: Date, timeZone: string): string {
  const wall = wallTimeOf(instant, timeZone);
  const date = formatDate(new Date(Date.UTC(wall.year, wall.month - 1, wall.day)));
  return `${date} ${twoDigits(wall.hour)}:${twoDigits(wall.minute)}`;
}

export function daysAfterDate(day: string, days: number): IsoDate {
  return formatDate(new Date(parseDate(day).getTime() + days * DAY_MS));
}

export function weekdayOfDate(day: string): number {
  return parseDate(day).getUTCDay();
}

const WALL_CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function zonedClockInstant(date: string, time: string, timeZone: string): Date | null {
  const day = isoDateSchema.safeParse(date);
  const clock = WALL_CLOCK.exec(time);
  if (!day.success || clock === null || !knownTimeZone(timeZone)) return null;
  const minuteOfDay = Number(clock[1]) * HOUR_MINUTES + Number(clock[2]);
  return zonedInstant(day.data, minuteOfDay, timeZone);
}
