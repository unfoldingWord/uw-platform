import { describe, expect, it } from 'vitest';
import { stopShown, syncStatus } from './status.ts';
import { emptyMeta } from './store.ts';
import { entry, replicaId } from './testing/rows.ts';

const now = new Date('2026-12-08T10:00:00.000Z');
const meta = { ...emptyMeta, replicaId, lastSyncedAt: '2026-12-08T09:00:00.000Z' };
const base = {
  meta,
  outbox: [],
  now,
  syncing: false,
  online: true,
  erased: false,
  refused: null,
  updateNeeded: false,
};

function keptCountdown(): void {
  const retention = { lastSyncedAt: '2026-11-10T09:00:00.000Z', maxOfflineDays: 30 };
  const soon = { kind: 'erase_soon', daysLeft: 2 };
  expect(syncStatus({ ...base, meta: null, retention })).toEqual(soon);
  expect(syncStatus({ ...base, meta: { ...meta, lastSyncedAt: null }, retention })).toEqual(soon);
}

describe('the sync status line', () => {
  it('is up to date with the time of the last sync', () => {
    expect(syncStatus(base)).toEqual({ kind: 'up_to_date', at: '2026-12-08T09:00:00.000Z' });
  });

  it('is not synced before a first sync', () => {
    expect(syncStatus({ ...base, meta: null })).toEqual({ kind: 'not_synced' });
  });

  it('is syncing while a sync runs', () => {
    expect(syncStatus({ ...base, syncing: true })).toEqual({ kind: 'syncing' });
  });

  it('is offline with the count of changes waiting', () => {
    const outbox = [entry(1), entry(2, { state: 'sending' }), entry(3, { state: 'sent' })];
    expect(syncStatus({ ...base, outbox, online: false })).toEqual({ kind: 'offline', waiting: 2 });
  });

  it('counts held changes as needing the person, ahead of offline and syncing', () => {
    const outbox = [entry(1, { state: 'held', held: { reason: 'conflict' } }), entry(2)];
    expect(syncStatus({ ...base, outbox, online: false, syncing: true })).toEqual({
      kind: 'needs_you',
      held: 1,
    });
  });

  it('warns that the copy will be erased, ahead of held changes', () => {
    const old = { ...meta, lastSyncedAt: '2026-11-10T09:00:00.000Z' };
    const outbox = [entry(1, { state: 'held', held: { reason: 'conflict' } })];
    expect(syncStatus({ ...base, meta: old, outbox })).toEqual({ kind: 'erase_soon', daysLeft: 2 });
  });

  it('counts down from the kept deadline when an update or a resync reset the meta', keptCountdown);

  it('says the copy is erased once it is past its offline age, even before a sync erases it', () => {
    const old = { ...meta, lastSyncedAt: '2026-11-01T09:00:00.000Z' };
    expect(syncStatus({ ...base, meta: old })).toEqual({ kind: 'erased' });
  });

  it('asks the person to sign in again', () => {
    expect(syncStatus({ ...base, meta: { ...meta, signedOut: true } })).toEqual({
      kind: 'sign_in',
    });
  });

  it('says the copy was erased, ahead of everything', () => {
    expect(syncStatus({ ...base, erased: true, meta: { ...meta, signedOut: true } })).toEqual({
      kind: 'erased',
    });
  });

  it('says the copy was removed and waits for the person to sign in again, ahead of an erasure', () => {
    const revoked = { ...emptyMeta, revoked: true };
    expect(syncStatus({ ...base, erased: true, meta: revoked })).toEqual({ kind: 'revoked' });
  });

  it('says the copy waits to learn whose it is, ahead of an expired session', () => {
    const unknown = { ...emptyMeta, signedOut: true, checkOwner: true };
    expect(syncStatus({ ...base, meta: unknown })).toEqual({ kind: 'check_owner' });
  });
});

describe('the sync status line when sync stops', () => {
  it('says sync is not available when the server refuses it, never up to date', () => {
    for (const reason of ['not_wired', 'pending_approval', 'not_permitted'] as const) {
      expect(syncStatus({ ...base, refused: reason })).toEqual({ kind: 'refused', reason });
      expect(syncStatus({ ...base, meta: null, refused: reason })).toEqual({
        kind: 'refused',
        reason,
      });
    }
  });

  it('says the app needs an update, ahead of a refusal and of held changes', () => {
    const outbox = [entry(1, { state: 'held', held: { reason: 'conflict' } })];
    expect(syncStatus({ ...base, outbox, refused: 'not_wired', updateNeeded: true })).toEqual({
      kind: 'update_needed',
    });
  });

  it('still says the copy was removed ahead of an update', () => {
    const revoked = { ...emptyMeta, revoked: true };
    expect(syncStatus({ ...base, meta: revoked, updateNeeded: true })).toEqual({
      kind: 'revoked',
    });
  });
});

describe('the stop a status line shows', () => {
  it('shows a refusal only for the reasons a person can be told about', () => {
    expect(stopShown({ outcome: 'refused', reason: 'pending_approval' })).toEqual({
      refused: 'pending_approval',
      updateNeeded: false,
    });
    expect(stopShown({ outcome: 'refused', reason: 'internal_error' })).toEqual({
      refused: null,
      updateNeeded: false,
    });
  });

  it('shows an update for a client that speaks another protocol', () => {
    expect(stopShown({ outcome: 'update_needed', reason: null })).toEqual({
      refused: null,
      updateNeeded: true,
    });
    expect(stopShown(null)).toEqual({ refused: null, updateNeeded: false });
  });
});
