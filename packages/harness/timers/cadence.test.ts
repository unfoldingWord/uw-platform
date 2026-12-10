import { describe, expect, it } from 'vitest';
import { cadenceFields, cadenceOf, dueSlots, slotAfter } from './cadence.ts';

const at = (text: string) => new Date(text);
const iso = (value: Date) => value.toISOString();

describe('HE-14 a timer cadence names its slots in UTC', () => {
  const daily = cadenceFields({ every: 'day', at: '03:00' });
  const weekly = cadenceFields({ every: 'week', weekday: 1, at: '14:30' });
  const monthly = cadenceFields({ every: 'month', day: 28, at: '23:59' });

  it('round-trips a cadence through its stored fields', () => {
    for (const cadence of [
      { every: 'day', at: '03:00' },
      { every: 'week', weekday: 1, at: '14:30' },
      { every: 'month', day: 28, at: '23:59' },
    ] as const) {
      expect(cadenceOf(cadenceFields(cadence))).toEqual(cadence);
    }
  });

  it('takes the next daily slot strictly after the instant', () => {
    expect(iso(slotAfter(daily, at('2026-12-09T02:59:00Z')))).toBe('2026-12-09T03:00:00.000Z');
    expect(iso(slotAfter(daily, at('2026-12-09T03:00:00Z')))).toBe('2026-12-10T03:00:00.000Z');
  });

  it('takes the next weekly slot on its weekday', () => {
    expect(iso(slotAfter(weekly, at('2026-12-09T00:00:00Z')))).toBe('2026-12-14T14:30:00.000Z');
    expect(iso(slotAfter(weekly, at('2026-12-14T14:30:00Z')))).toBe('2026-12-21T14:30:00.000Z');
  });

  it('takes the next monthly slot across a year end', () => {
    expect(iso(slotAfter(monthly, at('2026-12-28T23:59:00Z')))).toBe('2027-01-28T23:59:00.000Z');
    expect(iso(slotAfter(monthly, at('2026-12-01T00:00:00Z')))).toBe('2026-12-28T23:59:00.000Z');
  });

  it('fires only the newest due slot and names each older one late', () => {
    const due = dueSlots(daily, at('2026-12-06T03:00:00Z'), at('2026-12-09T05:00:00Z'), 31);
    expect(due && iso(due.fire)).toBe('2026-12-09T03:00:00.000Z');
    expect(due?.late.map(iso)).toEqual([
      '2026-12-06T03:00:00.000Z',
      '2026-12-07T03:00:00.000Z',
      '2026-12-08T03:00:00.000Z',
    ]);
    expect(due && iso(due.next)).toBe('2026-12-10T03:00:00.000Z');
  });

  it('keeps no more late slots than it is asked to', () => {
    const due = dueSlots(daily, at('2026-11-01T03:00:00Z'), at('2026-12-09T05:00:00Z'), 2);
    expect(due?.late.map(iso)).toEqual(['2026-12-07T03:00:00.000Z', '2026-12-08T03:00:00.000Z']);
  });

  it('has nothing due before its first slot', () => {
    expect(dueSlots(daily, at('2026-12-10T03:00:00Z'), at('2026-12-09T05:00:00Z'), 31)).toBeNull();
  });
});
