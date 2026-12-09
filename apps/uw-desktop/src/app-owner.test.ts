import { describe, expect, it } from 'vitest';
import { emptyMeta } from '@uw/sync-client/store';
import { entry, idOf, page } from '@uw/sync-client/testing/rows';
import { SETTINGS_PATH } from './screens/paths.ts';
import { platform, pulled, syncedMeta } from './testing/replies.ts';
import { click, desktopWorld, outcomeOf, statusText, submit } from './testing/world.ts';

function text(document: Document): string {
  return (document.body.textContent ?? '').replace(/\s+/g, ' ');
}

const hold = { area: '60-69' as const, until: '2026-12-20T23:59:59.000Z' };

describe('the settings screen of a copy hidden until its owner is confirmed', () => {
  it('counts the changes sign out would erase and shows what the copy really holds', async () => {
    const world = await desktopWorld({
      meta: { ...syncedMeta, checkOwner: true, holds: [hold] },
      path: SETTINGS_PATH,
      seed: async (store) => {
        await store.putOutbox(entry(1));
        await store.putOutbox(entry(2));
      },
    });
    const words = text(world.document);
    expect(words).toContain('2 changes waiting to be sent are erased too.');
    expect(words).toContain('60-69 Field Programs');
    expect(words).not.toContain('holds no sensitive area');
    expect(words).not.toContain('Sync this copy once');
    expect(
      world.document.querySelector('form[data-command="request_replica_hold"]'),
    ).not.toBeNull();
  });
});

describe('signing in on a computer that kept a copy', () => {
  it('hides the copy until a pull confirms whose it is, even when that pull fails', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      path: `/pages/${idOf(1)}`,
      state: 'signed_out',
      answer: () => ({ status: 401, json: null }),
      seed: async (store) => store.putRows('pages', [page(1, { title: 'Ana private' })]),
    });
    expect(statusText(world)).toBe('Sign in again to sync this copy.');
    world.bridge.answer = () => ({ status: 500, json: null });
    click(world, '[data-sync-action] [data-desktop-action="sign_in"]');
    await world.desktop.settled();
    expect(world.bridge.calls).toEqual(['sign_in']);
    const meta = await world.store.getMeta();
    expect(meta?.checkOwner).toBe(true);
    expect(meta?.signedOut).toBe(false);
    expect(world.document.querySelector('h1')?.textContent).not.toContain('Ana private');
    expect(statusText(world)).toBe('Someone signed in again. This copy is hidden until it syncs.');
  });

  it('keeps an outbox kept through an app update hidden when the sign-in sync fails', async () => {
    const world = await desktopWorld({
      meta: { ...emptyMeta, signedOut: true, checkOwner: true },
      path: SETTINGS_PATH,
      state: 'signed_out',
      answer: () => ({ status: 401, json: null }),
      seed: async (store) => store.putOutbox(entry(1)),
    });
    world.bridge.answer = () => ({ status: 500, json: null });
    submit(world, 'form[data-command="sign_in"]');
    await world.desktop.settled();
    expect((await world.store.getMeta())?.checkOwner).toBe(true);
    expect(statusText(world)).toBe('Someone signed in again. This copy is hidden until it syncs.');
  });

  it('shows the copy again once the pull confirms the same person', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      path: `/pages/${idOf(1)}`,
      state: 'signed_out',
      answer: () => ({ status: 401, json: null }),
      seed: async (store) => store.putRows('pages', [page(1, { title: 'Ana private' })]),
    });
    world.bridge.answer = platform(pulled());
    click(world, '[data-sync-action] [data-desktop-action="sign_in"]');
    await world.desktop.settled();
    expect((await world.store.getMeta())?.checkOwner).toBe(false);
    expect(world.document.querySelector('h1')?.textContent).toContain('Ana private');
  });
});

describe('signing out when the computer keeps the sign-in', () => {
  it('does not sync the copy back until the person signs in again', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      path: SETTINGS_PATH,
      answer: platform(),
      seed: async (store) => store.putRows('pages', [page(1)]),
    });
    world.bridge.signOut = async () => {
      throw 'keychain';
    };
    submit(world, 'form[data-command="sign_out"]');
    await world.desktop.settled();
    expect(outcomeOf(world, 'form[data-command="sign_out"]')).toBe(
      'This copy was erased, but this computer did not let the app forget your sign-in. It does not sync again until you sign in.',
    );
    const before = world.bridge.requests.length;
    world.window.dispatchEvent(new world.window.Event('online'));
    await world.tick(300_000);
    expect(world.bridge.requests.length).toBe(before);
    expect(await world.store.getRow('pages', idOf(1))).toBeNull();
    expect((await world.store.getMeta())?.signedOut).toBe(true);
    expect(statusText(world)).toBe('Sign in again to sync this copy.');
    expect(world.document.querySelector('form[data-command="sign_in"]')).not.toBeNull();
  });

  it('starts a new copy when the person signs in again', async () => {
    const world = await desktopWorld({ meta: syncedMeta, path: SETTINGS_PATH, answer: platform() });
    world.bridge.signOut = async () => {
      throw 'keychain';
    };
    submit(world, 'form[data-command="sign_out"]');
    await world.desktop.settled();
    submit(world, 'form[data-command="sign_in"]');
    await world.desktop.settled();
    const registered = world.bridge.requests.filter((request) =>
      request.path.endsWith('/replicas'),
    );
    expect(registered).toHaveLength(1);
    expect(statusText(world)).toBe('Up to date as of 2026-12-08 09:59 UTC');
  });
});
