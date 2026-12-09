import { describe, expect, it } from 'vitest';
import { SYNC_PROTOCOL } from '@uw/contracts';
import { bodyOf, platform, pulled, registeredAs, syncedMeta } from './testing/replies.ts';
import { click, desktopWorld, statusText } from './testing/world.ts';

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
    expect(statusText(world)).toBe('Up to date as of 2026-12-08 09:59 UTC');
  });

  it('syncs again when the computer comes back online and every few minutes', async () => {
    const world = await desktopWorld({ meta: syncedMeta, answer: platform() });
    const before = world.bridge.requests.length;
    world.window.dispatchEvent(new world.window.Event('online'));
    await world.desktop.settled();
    expect(world.bridge.requests.length).toBe(before + 1);
    await world.tick(300_000);
    expect(world.bridge.requests.length).toBe(before + 2);
  });

  it('says it is offline with the count of changes waiting when the platform cannot be reached', async () => {
    const world = await desktopWorld({ meta: syncedMeta });
    expect(statusText(world)).toBe('Offline. Nothing waits to be sent.');
  });

  it('offers to sync now while offline, so a person need not wait for the next try', async () => {
    const world = await desktopWorld({ meta: syncedMeta });
    expect(action(world)?.getAttribute('data-desktop-action')).toBe('sync');
    expect(action(world)?.textContent?.trim()).toBe('Sync now');
    world.bridge.answer = platform();
    click(world, '[data-sync-action] [data-desktop-action="sync"]');
    await world.desktop.settled();
    expect(statusText(world)).toBe('Up to date as of 2026-12-08 09:59 UTC');
  });
});

describe('the status line says why sync stopped and offers the way on', () => {
  it('asks for a sign-in with a button that runs the sign-in and syncs again', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      state: 'signed_out',
      answer: () => ({ status: 401, json: null }),
    });
    expect(statusText(world)).toBe('Sign in again to sync this copy.');
    expect(action(world)?.textContent?.trim()).toBe('Sign in again');
    world.bridge.answer = platform();
    click(world, '[data-sync-action] [data-desktop-action="sign_in"]');
    await world.desktop.settled();
    expect(world.bridge.calls).toEqual(['sign_in']);
    expect(statusText(world)).toBe('Up to date as of 2026-12-08 09:59 UTC');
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
  it('says a revoked copy was removed and offers to sign out', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      answer: platform({ status: 200, json: { status: 'revoked', protocol: SYNC_PROTOCOL } }),
    });
    expect(statusText(world)).toContain('This copy was removed from this device.');
    expect(action(world)?.getAttribute('data-desktop-action')).toBe('sign_out');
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
