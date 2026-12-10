import { describe, expect, it } from 'vitest';
import { emptyMeta } from '@uw/sync-client/store';
import { entry, idOf, page } from '@uw/sync-client/testing/rows';
import { SETTINGS_PATH } from './screens/paths.ts';
import { SYNC_PROTOCOL } from '@uw/contracts';
import type { PlatformRequest } from './bridge.ts';
import type { FakeAnswer } from './testing/fake-bridge.ts';
import { bodyOf, platform, pulled, registeredAs, syncedMeta } from './testing/replies.ts';
import { callsOf, click, desktopWorld, hear, statusText, submit } from './testing/world.ts';

function text(document: Document): string {
  return (document.body.textContent ?? '').replace(/\s+/g, ' ');
}

const hold = { area: '60-69' as const, until: '2026-12-20T23:59:59.000Z' };

describe('the settings screen of a copy hidden until its owner is confirmed', () => {
  it('shows what the copy really holds', async () => {
    const world = await desktopWorld({
      meta: { ...syncedMeta, checkOwner: true, holds: [hold] },
      path: SETTINGS_PATH,
      seed: async (store) => {
        await store.putOutbox(entry(1));
        await store.putOutbox(entry(2));
      },
    });
    const words = text(world.document);
    expect(words).toContain('60-69 Field Programs');
    expect(words).not.toContain('holds no sensitive area');
    expect(words).not.toContain('Sync this copy once');
    expect(
      world.document.querySelector('form[data-command="request_replica_hold"]'),
    ).not.toBeNull();
  });
});

async function signedOutWorld(path: string) {
  return desktopWorld({
    meta: syncedMeta,
    path,
    answer: () => ({ status: 401, json: null }),
    seed: async (store) => store.putRows('pages', [page(1, { title: 'Ana private' })]),
  });
}

async function nextTick(world: Awaited<ReturnType<typeof desktopWorld>>) {
  world.clock.at = new Date(world.clock.at.getTime() + 60_000);
  await hear(world, { kind: 'tick' });
}

describe('signing in on a computer that kept a copy', () => {
  it('hides the copy until a pull confirms whose it is, even when that pull fails', async () => {
    const world = await signedOutWorld(`/pages/${idOf(1)}`);
    expect(statusText(world)).toBe('Sign in again to sync this copy.');
    world.bridge.answer = () => ({ status: 500, json: null });
    click(world, '[data-sync-action] [data-desktop-action="sign_in"]');
    await world.desktop.settled();
    expect(callsOf(world, 'surface_show_live')).toEqual([['/?uw-sign-in=1']]);
    await nextTick(world);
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
      answer: () => ({ status: 401, json: null }),
      seed: async (store) => store.putOutbox(entry(1)),
    });
    world.bridge.answer = () => ({ status: 500, json: null });
    submit(world, 'form[data-command="sign_in"]');
    await world.desktop.settled();
    await nextTick(world);
    expect((await world.store.getMeta())?.checkOwner).toBe(true);
    expect(statusText(world)).toBe('Someone signed in again. This copy is hidden until it syncs.');
  });

  it('shows the copy again once the pull confirms the same person', async () => {
    const world = await signedOutWorld(`/pages/${idOf(1)}`);
    world.bridge.answer = platform(pulled());
    click(world, '[data-sync-action] [data-desktop-action="sign_in"]');
    await world.desktop.settled();
    await nextTick(world);
    expect((await world.store.getMeta())?.checkOwner).toBe(false);
    expect(world.document.querySelector('h1')?.textContent).toContain('Ana private');
  });
});

const otherReplica = idOf(0x99);
const bob = { id: idOf(0x77), name: 'Bob Lee' };

function signedInAsBob(request: PlatformRequest): FakeAnswer {
  if (request.path === '/api/sync/replicas') {
    return registeredAs(SYNC_PROTOCOL, { replicaId: otherReplica, person: bob });
  }
  if (request.path !== '/api/sync/pull') return { status: 200, json: { status: 'accepted' } };
  const mine = (bodyOf(request) as { replicaId?: string }).replicaId === otherReplica;
  return mine ? pulled() : { status: 403, json: { status: 'error', reason: 'not_permitted' } };
}

describe('a different person signs in inside the window', () => {
  it("never sends the first person's changes, and erases their copy before showing it", async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      path: `/pages/${idOf(1)}`,
      answer: () => ({ status: 401, json: null }),
      seed: async (store) => {
        await store.putRows('pages', [page(1, { title: 'Ana private' })]);
        await store.putOutbox(entry(1));
      },
    });
    world.bridge.answer = signedInAsBob;
    await world.tick(10_000);
    const paths = world.bridge.requests.map((request) => request.path);
    expect(paths.filter((path) => !path.startsWith('/api/sync/'))).toEqual([]);
    expect(await world.store.listOutbox()).toEqual([]);
    expect(await world.store.getRow('pages', idOf(1))).toBeNull();
    expect((await world.store.getMeta())?.person).toEqual(bob);
    expect(world.document.body.textContent).not.toContain('Ana private');
  });
});
