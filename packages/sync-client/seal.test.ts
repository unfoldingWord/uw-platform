import { describe, expect, it } from 'vitest';
import { sealState } from './seal.ts';
import { emptyMeta } from './store.ts';

const synced = { ...emptyMeta, lastSyncedAt: '2026-11-01T00:00:00.000Z', maxOfflineDays: 30 };
const day = (n: number) => new Date(Date.parse('2026-11-01T00:00:00.000Z') + n * 86_400_000);

describe('the seal state of a replica', () => {
  it('is fresh before day 25 and when it never synced', () => {
    expect(sealState(synced, day(24.9))).toEqual({ kind: 'fresh' });
    expect(sealState(emptyMeta, day(400))).toEqual({ kind: 'fresh' });
  });

  it('warns from day 25 with the whole days left', () => {
    expect(sealState(synced, day(25))).toEqual({ kind: 'warn', daysLeft: 5 });
    expect(sealState(synced, day(29.5))).toEqual({ kind: 'warn', daysLeft: 1 });
    expect(sealState(synced, day(30))).toEqual({ kind: 'warn', daysLeft: 0 });
  });

  it('erases once more than the maximum offline days have passed', () => {
    expect(sealState(synced, day(30.01))).toEqual({ kind: 'erase' });
  });

  it('follows the maximum the server sent', () => {
    const short = { ...synced, maxOfflineDays: 10 };
    expect(sealState(short, day(5))).toEqual({ kind: 'warn', daysLeft: 5 });
    expect(sealState(short, day(11))).toEqual({ kind: 'erase' });
  });
});
