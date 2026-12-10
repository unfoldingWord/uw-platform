import type { TimerCadence } from '@uw/contracts';
import type { TimerRow } from '../ports.ts';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const WALK_MOST = 1000;

export type CadenceFields = Pick<TimerRow, 'every' | 'atMinute' | 'weekday' | 'monthDay'>;

function minuteOf(at: string): number {
  const [hours = 0, minutes = 0] = at.split(':').map(Number);
  return hours * 60 + minutes;
}

function clockOf(atMinute: number): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(Math.floor(atMinute / 60))}:${pad(atMinute % 60)}`;
}

export function cadenceFields(cadence: TimerCadence): CadenceFields {
  const atMinute = minuteOf(cadence.at);
  if (cadence.every === 'week') {
    return { every: 'week', atMinute, weekday: cadence.weekday, monthDay: null };
  }
  if (cadence.every === 'month') {
    return { every: 'month', atMinute, weekday: null, monthDay: cadence.day };
  }
  return { every: 'day', atMinute, weekday: null, monthDay: null };
}

export function cadenceOf(fields: CadenceFields): TimerCadence {
  const at = clockOf(fields.atMinute);
  if (fields.every === 'week') return { every: 'week', weekday: fields.weekday ?? 0, at };
  if (fields.every === 'month') return { every: 'month', day: fields.monthDay ?? 1, at };
  return { every: 'day', at };
}

function dayStart(instant: Date): number {
  return Date.UTC(instant.getUTCFullYear(), instant.getUTCMonth(), instant.getUTCDate());
}

function monthSlot(year: number, month: number, fields: CadenceFields): number {
  return Date.UTC(year, month, fields.monthDay ?? 1) + fields.atMinute * MINUTE;
}

function nextMonthly(after: Date, fields: CadenceFields): Date {
  const year = after.getUTCFullYear();
  const month = after.getUTCMonth();
  const here = monthSlot(year, month, fields);
  return new Date(here > after.getTime() ? here : monthSlot(year, month + 1, fields));
}

export function slotAfter(fields: CadenceFields, after: Date): Date {
  if (fields.every === 'month') return nextMonthly(after, fields);
  const start = dayStart(after);
  const ahead = fields.every === 'week' ? ((fields.weekday ?? 0) - after.getUTCDay() + 7) % 7 : 0;
  const step = fields.every === 'week' ? 7 * DAY : DAY;
  const candidate = start + ahead * DAY + fields.atMinute * MINUTE;
  return new Date(candidate > after.getTime() ? candidate : candidate + step);
}

export type DueSlots = {
  readonly fire: Date;
  readonly late: readonly Date[];
  readonly next: Date;
};

export function dueSlots(
  fields: CadenceFields,
  first: Date,
  at: Date,
  keepLate: number,
): DueSlots | null {
  if (first.getTime() > at.getTime()) return null;
  const seen: Date[] = [];
  let slot = first;
  for (let walked = 0; slot.getTime() <= at.getTime() && walked < WALK_MOST; walked += 1) {
    seen.push(slot);
    if (seen.length > keepLate + 1) seen.shift();
    slot = slotAfter(fields, slot);
  }
  const fire = seen.at(-1) ?? first;
  const next = slot.getTime() > at.getTime() ? slot : slotAfter(fields, at);
  return { fire, late: seen.slice(0, -1), next };
}
