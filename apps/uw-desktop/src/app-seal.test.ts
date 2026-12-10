import { describe, expect, it } from 'vitest';
import { idOf, page } from '@uw/sync-client/testing/rows';
import { syncedMeta } from './testing/replies.ts';
import { desktopWorld, statusText } from './testing/world.ts';

const day = 86_400_000;

describe('the desktop seals an expired copy', () => {
  it('erases a copy past its offline limit at launch, before it shows anything from it', async () => {
    const world = await desktopWorld({
      meta: { ...syncedMeta, lastSyncedAt: '2026-11-01T09:00:00.000Z' },
      seed: async (store) => store.putRows('pages', [page(1)]),
    });
    expect(await world.store.getRow('pages', idOf(1))).toBeNull();
    expect(statusText(world)).toBe('This copy was erased. Connect to start a new one.');
  });

  it('erases the copy on its timer when the limit passes while the app stays open', async () => {
    const world = await desktopWorld({
      meta: { ...syncedMeta, lastSyncedAt: '2026-11-09T09:00:00.000Z' },
      seed: async (store) => store.putRows('pages', [page(1)]),
    });
    expect(statusText(world)).toBe('This copy is erased in 1 day unless you connect.');
    await world.tick(2 * day);
    expect(await world.store.getRow('pages', idOf(1))).toBeNull();
    expect(statusText(world)).toBe('This copy was erased. Connect to start a new one.');
  });

  it('purges a sensitive area when its hold ends, even with no connection', async () => {
    const holds = [{ area: '60-69' as const, until: '2026-12-08T12:00:00.000Z' }];
    const world = await desktopWorld({
      meta: { ...syncedMeta, held: ['10-19', '60-69'], holds },
      seed: async (store) =>
        store.putRows('pages', [page(1, { jdArea: '60-69' }), page(2, { jdArea: '10-19' })]),
    });
    expect(await world.store.getRow('pages', idOf(1))).not.toBeNull();
    await world.tick(day);
    expect(await world.store.getRow('pages', idOf(1))).toBeNull();
    expect(await world.store.getRow('pages', idOf(2))).not.toBeNull();
    expect((await world.store.getMeta())?.holds).toEqual([]);
  });
});

describe('the desktop never draws an area whose hold has ended', () => {
  it('purges a lapsed sensitive area before drawing, between timer ticks', async () => {
    const holds = [{ area: '60-69' as const, until: '2026-12-08T10:00:30.000Z' }];
    const world = await desktopWorld({
      meta: { ...syncedMeta, held: ['10-19', '60-69'], holds },
      seed: async (store) =>
        store.putRows('pages', [page(1, { jdArea: '60-69', title: 'Secret plan' })]),
    });
    world.clock.at = new Date('2026-12-08T10:00:45.000Z');
    await world.desktop.router.go(`/pages/${idOf(1)}`);
    expect(world.document.querySelector('h1')?.textContent).not.toContain('Secret plan');
    expect(await world.store.getRow('pages', idOf(1))).toBeNull();
  });
});
