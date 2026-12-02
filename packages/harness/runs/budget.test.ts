import { describe, expect, it } from 'vitest';
import { budgetSpent, monthWindows, spentMinorOf } from './budget.ts';

describe('HE-11 HE-12 a monthly budget', () => {
  it('is spent once the month-to-date cost reaches it, and a budget of zero allows no spend', () => {
    expect(budgetSpent(0, 0)).toBe(true);
    expect(budgetSpent(9, 10)).toBe(false);
    expect(budgetSpent(10, 10)).toBe(true);
    expect(budgetSpent(12, 10)).toBe(true);
  });

  it('counts metered model cost and compute together, and never subscription tokens', () => {
    expect(spentMinorOf({ meteredMinor: 7, computeMinor: 3, subscriptionTokens: 900 })).toBe(10);
  });
});

describe('HE-13 the months a workflow cost is read for', () => {
  it('are this UTC calendar month so far and the whole month before it', () => {
    expect(monthWindows(new Date('2026-01-15T23:30:00.000Z'))).toEqual({
      month: new Date('2026-01-01T00:00:00.000Z'),
      previous: new Date('2025-12-01T00:00:00.000Z'),
    });
  });
});
