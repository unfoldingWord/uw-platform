import { describe, expect, it } from 'vitest';
import type { SyncReport } from '@uw/sync-client/engine';
import { memoryStore } from '@uw/sync-client/memory-store';
import { emptyMeta } from '@uw/sync-client/store';
import { entry, replicaId } from '@uw/sync-client/testing/rows';
import { offlineConfigOf } from './offline-config.ts';
import { replicaLabel } from './label.ts';
import { statusMessage, statusNow } from './status-core.ts';
import { createSyncLoop, NAVIGATION_GAP_MS, type LoopState } from './sync-loop.ts';

const synced: SyncReport = {
  outcome: 'synced',
  reason: null,
  rounds: 1,
  erased: false,
  sent: 0,
  held: 0,
  waiting: 0,
  syncedAt: '2026-12-08T09:00:00.000Z',
};

function gate(): { promise: Promise<void>; open: () => void } {
  let open = (): void => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

function loopWith(sync: () => Promise<SyncReport>, clock: { at: number }) {
  const published: LoopState[] = [];
  const loop = createSyncLoop({
    sync,
    now: () => clock.at,
    publish: (state) => {
      published.push(state);
      return Promise.resolve();
    },
  });
  return { loop, published };
}

describe('OF the service worker runs one sync at a time', () => {
  it('shares the one in-flight run with every trigger that arrives while it runs', async () => {
    const held = gate();
    let runs = 0;
    const { loop, published } = loopWith(
      async () => {
        runs += 1;
        await held.promise;
        return synced;
      },
      { at: 0 },
    );
    const first = loop.run();
    const second = loop.run();
    held.open();
    expect(await first).toEqual(synced);
    expect(await second).toEqual(synced);
    expect(runs).toBe(1);
    expect(published.map((state) => state.syncing)).toEqual([true, false]);
    expect(published.at(-1)?.report).toEqual(synced);
    await loop.run();
    expect(runs).toBe(2);
  });

  it('syncs after a navigation at most once a minute', async () => {
    let runs = 0;
    const clock = { at: 1_000 };
    const { loop } = loopWith(() => {
      runs += 1;
      return Promise.resolve(synced);
    }, clock);
    expect(await loop.afterNavigation()).toEqual(synced);
    clock.at += NAVIGATION_GAP_MS - 1;
    expect(await loop.afterNavigation()).toBeNull();
    clock.at += 1;
    expect(await loop.afterNavigation()).toEqual(synced);
    expect(runs).toBe(2);
  });
});

describe('OF nothing syncs while the person signs out', () => {
  it('waits for the run in flight, then starts no run until the sign out is done', async () => {
    const held = gate();
    const signedOut = gate();
    const steps: string[] = [];
    const { loop } = loopWith(
      async () => {
        steps.push('sync');
        await held.promise;
        return synced;
      },
      { at: 0 },
    );
    const running = loop.run();
    const holding = loop.hold(async () => {
      steps.push('sign out');
      await signedOut.promise;
    });
    held.open();
    await running;
    await Promise.resolve();
    const during = await loop.run();
    expect(during.outcome).toBe('signed_out');
    signedOut.open();
    await holding;
    expect(steps).toEqual(['sync', 'sign out']);
    await loop.run();
    expect(steps).toEqual(['sync', 'sign out', 'sync']);
  });
});

describe('OF a failed sync never blocks the next one', () => {
  it('turns a sync that throws into a refused report, so the next trigger can run again', async () => {
    let runs = 0;
    const { loop } = loopWith(
      () => {
        runs += 1;
        return runs === 1 ? Promise.reject(new Error('boom')) : Promise.resolve(synced);
      },
      { at: 0 },
    );
    const failed = await loop.run();
    expect(failed.outcome).toBe('refused');
    expect(failed.reason).toBe('internal_error');
    expect(await loop.run()).toEqual(synced);
  });
});

describe('OF the status the service worker posts to its pages', () => {
  const now = new Date('2026-12-08T10:00:00.000Z');

  it('says up to date after a sync, offline with the waiting count when the network failed, and syncing while it runs', async () => {
    const store = memoryStore();
    await store.putMeta({
      ...emptyMeta,
      replicaId,
      cursor: 'c',
      lastSyncedAt: synced.syncedAt,
    });
    await store.putOutbox(entry(1));
    expect(await statusNow(store, { syncing: false, report: synced }, now)).toEqual({
      kind: 'up_to_date',
      at: synced.syncedAt,
    });
    const offline = { ...synced, outcome: 'offline' as const };
    expect(await statusNow(store, { syncing: false, report: offline }, now)).toEqual({
      kind: 'offline',
      waiting: 1,
    });
    expect(await statusNow(store, { syncing: true, report: null }, now)).toEqual({
      kind: 'syncing',
    });
  });

  it('says erased only when a run erased the copy and could not start a new one', async () => {
    const store = memoryStore();
    const erased = { ...synced, erased: true, outcome: 'offline' as const };
    expect(await statusNow(store, { syncing: false, report: erased }, now)).toEqual({
      kind: 'erased',
    });
    await store.putMeta({ ...emptyMeta, replicaId, cursor: 'c', lastSyncedAt: synced.syncedAt });
    const restarted = { ...synced, erased: true };
    expect((await statusNow(store, { syncing: false, report: restarted }, now)).kind).toBe(
      'up_to_date',
    );
  });
});

describe('OF the status the service worker posts when sync stops', () => {
  const now = new Date('2026-12-08T10:00:00.000Z');

  it('says sync is not available when the server refuses it, and an update when it speaks another protocol', async () => {
    const store = memoryStore();
    await store.putMeta({ ...emptyMeta, replicaId, cursor: 'c', lastSyncedAt: synced.syncedAt });
    const notWired = { ...synced, outcome: 'refused' as const, reason: 'not_wired' };
    expect(await statusNow(store, { syncing: false, report: notWired }, now)).toEqual({
      kind: 'refused',
      reason: 'not_wired',
    });
    const skewed = { ...synced, outcome: 'update_needed' as const };
    expect(await statusNow(store, { syncing: false, report: skewed }, now)).toEqual({
      kind: 'update_needed',
    });
  });

  it('posts a typed message', () => {
    expect(statusMessage({ kind: 'syncing' })).toEqual({
      type: 'sync-status',
      status: { kind: 'syncing' },
    });
  });
});

describe('OF the injected offline settings', () => {
  it('reads the settings the route injects and treats anything else as off', () => {
    const given = {
      appCssPath: '/assets/app-0123456789ab.css',
      islandsPath: '/assets/islands-0123456789ab.js',
      wordmarkPath: '/assets/w.png',
      markPath: '/assets/m.png',
      offline: true,
    };
    expect(offlineConfigOf(given)).toEqual(given);
    expect(offlineConfigOf({ ...given, offline: 'yes' }).offline).toBe(false);
    expect(offlineConfigOf(undefined).offline).toBe(false);
  });
});

describe('OF the replica is labelled by its browser', () => {
  it.each([
    [
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
      'Safari on macOS',
    ],
    [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0',
      'Edge on Windows',
    ],
    [
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
      'Chrome on Linux',
    ],
    ['Mozilla/5.0 (Android 14; Mobile; rv:132.0) Gecko/132.0 Firefox/132.0', 'Firefox on Android'],
    ['', 'This browser'],
  ])('%s is %s', (agent, label) => {
    expect(replicaLabel(agent)).toBe(label);
  });
});
