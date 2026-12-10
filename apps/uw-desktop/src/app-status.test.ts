import { describe, expect, it } from 'vitest';
import { SYNC_PROTOCOL } from '@uw/contracts';
import { idOf, page } from '@uw/sync-client/testing/rows';
import { bodyOf, platform, pulled, registeredAs, syncedMeta } from './testing/replies.ts';
import { callsOf, click, desktopWorld, hear, statusText } from './testing/world.ts';

function action(world: Awaited<ReturnType<typeof desktopWorld>>): Element | null {
  return world.document.querySelector(
    '[data-sync-action] [data-desktop-action], [data-sync-action] a',
  );
}

describe('the desktop syncs as a desktop through the shell', () => {
  it('registers as a desktop named for this computer, then says it is up to date', async () => {
    const world = await desktopWorld({ answer: platform() });
    expect(bodyOf(world.bridge.requests.at(0))).toEqual({
      protocol: SYNC_PROTOCOL,
      platform: 'desktop',
      label: 'Desktop on studio-laptop',
    });
    expect(world.bridge.requests.map((request) => request.path)).toEqual([
      '/api/sync/replicas',
      '/api/sync/pull',
    ]);
    expect(statusText(world)).toBe('Up to date as of 9:59 AM');
  });

  it('asks the shell to probe when the computer says it is online, and syncs every few minutes', async () => {
    const world = await desktopWorld({ meta: syncedMeta, answer: platform() });
    const before = world.bridge.requests.length;
    world.window.dispatchEvent(new world.window.Event('online'));
    await world.desktop.settled();
    expect(callsOf(world, 'surface_probe_now')).toEqual([[]]);
    expect(world.bridge.requests.length).toBe(before);
    await world.tick(300_000);
    expect(world.bridge.requests.length).toBe(before + 1);
  });

  it('says it is offline with the count of changes waiting when the platform cannot be reached', async () => {
    const world = await desktopWorld({ meta: syncedMeta });
    expect(statusText(world)).toBe('Offline. Nothing waits to be sent.');
  });

  it('offers to try now while offline, which asks the shell to probe and syncs at once', async () => {
    const world = await desktopWorld({ meta: syncedMeta });
    expect(action(world)?.getAttribute('data-desktop-action')).toBe('try_now');
    expect(action(world)?.textContent?.trim()).toBe('Try now');
    world.bridge.answer = platform();
    click(world, '[data-sync-action] [data-desktop-action="try_now"]');
    await world.desktop.settled();
    expect(callsOf(world, 'surface_probe_now')).toEqual([[]]);
    expect(statusText(world)).toBe('Up to date as of 9:59 AM');
  });
});

describe('a sync that did not finish', () => {
  it('tries again within the 30 seconds the live status promises while offline', async () => {
    const world = await desktopWorld({ meta: syncedMeta });
    expect(world.bridge.views.at(-1)).toMatchObject({ kind: 'sync_failed', count: 30 });
    const before = world.bridge.requests.length;
    await world.tick(20_000);
    expect(world.bridge.requests.length).toBe(before);
    await world.tick(10_000);
    expect(world.bridge.requests.length).toBe(before + 1);
  });

  it('keeps the page as drawn when a retry ends as the last one did', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      path: `/pages/${idOf(1)}`,
      seed: async (store) => store.putRows('pages', [page(1)]),
    });
    world.document.body.setAttribute('data-kept', 'yes');
    const before = world.bridge.requests.length;
    await world.tick(30_000);
    expect(world.bridge.requests.length).toBe(before + 1);
    expect(world.document.body.getAttribute('data-kept')).toBe('yes');
  });

  it('redraws when the sync itself purges an area whose hold ended', async () => {
    const holds = [{ area: '60-69' as const, until: '2026-12-08T12:00:00.000Z' }];
    const world = await desktopWorld({
      meta: { ...syncedMeta, held: ['10-19', '60-69'], holds },
      path: `/pages/${idOf(1)}`,
      seed: async (store) => store.putRows('pages', [page(1, { jdArea: '60-69' })]),
    });
    expect(world.document.querySelector('h1')?.textContent?.trim()).toBe('Page 1');
    world.clock.at = new Date('2026-12-08T13:00:00.000Z');
    await hear(world, { kind: 'sync' });
    expect(world.document.querySelector('h1')?.textContent?.trim()).not.toBe('Page 1');
  });
});

describe('the status line says why sync stopped and offers the way on', () => {
  it('asks for a sign-in with a button that shows the sign-in of the live platform', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      answer: () => ({ status: 401, json: null }),
    });
    expect(statusText(world)).toBe('Sign in again to sync this copy.');
    expect(action(world)?.textContent?.trim()).toBe('Sign in again');
    click(world, '[data-sync-action] [data-desktop-action="sign_in"]');
    await world.desktop.settled();
    expect(callsOf(world, 'surface_show_live')).toEqual([['/?uw-sign-in=1']]);
  });

  it('syncs within seconds once the person has signed in on the live page', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      answer: () => ({ status: 401, json: null }),
    });
    world.bridge.answer = platform();
    await world.tick(10_000);
    expect(statusText(world)).toBe('Up to date as of 9:59 AM');
    expect(world.bridge.views.at(-1)).toMatchObject({ kind: 'up_to_date' });
  });

  it('says the app needs an update when the platform speaks another protocol', async () => {
    const world = await desktopWorld({ answer: platform(pulled(), registeredAs(2)) });
    expect(statusText(world)).toBe('This app needs an update to keep syncing.');
    expect(statusText(world)).not.toContain('Up to date');
  });

  it('says sync is not available, in plain words, when the platform refuses it', async () => {
    const world = await desktopWorld({
      answer: () => ({ status: 403, json: { status: 'error', reason: 'not_wired' } }),
    });
    expect(statusText(world)).toBe(
      'Sync is not available: offline copies are not turned on for this platform.',
    );
  });
});

describe('the status line for a copy that cannot be shown or kept', () => {
  it('says a revoked copy was removed and links to the sign-out screen', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      answer: platform({ status: 200, json: { status: 'revoked', protocol: SYNC_PROTOCOL } }),
    });
    expect(statusText(world)).toContain('This copy was removed from this device.');
    expect(action(world)?.getAttribute('href')).toBe('/desktop/sign-out');
    expect(action(world)?.textContent?.trim()).toBe('Sign out and sign in again');
  });

  it('hides a copy someone else may own until it syncs, and offers to sync now', async () => {
    const world = await desktopWorld({ meta: { ...syncedMeta, checkOwner: true } });
    expect(statusText(world)).toBe('Someone signed in again. This copy is hidden until it syncs.');
    expect(action(world)?.getAttribute('data-desktop-action')).toBe('sync');
  });

  it('links changes that need the person to the reconnect review', async () => {
    const { entry } = await import('@uw/sync-client/testing/rows');
    const world = await desktopWorld({
      meta: syncedMeta,
      seed: async (store) => store.putOutbox(entry(1, { state: 'held' })),
    });
    expect(statusText(world)).toBe('1 change needs you');
    expect(action(world)?.getAttribute('href')).toBe('/offline/reconnect');
  });
});
