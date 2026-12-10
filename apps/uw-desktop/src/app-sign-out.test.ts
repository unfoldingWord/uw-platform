import { describe, expect, it } from 'vitest';
import { entry, idOf, page } from '@uw/sync-client/testing/rows';
import { platform, syncedMeta } from './testing/replies.ts';
import {
  callsOf,
  desktopWorld,
  hear,
  outcomeOf,
  statusText,
  submit,
  type World,
} from './testing/world.ts';

const SIGN_OUT = '/desktop/sign-out';
const confirm = 'form[data-command="sign_out"]';
const fileText = (n: number) =>
  `---\nuw_id: ${idOf(n)}\nuw_version: 1\ntitle: Page ${n}\n---\n\nBody ${n}\n`;

function text(world: World): string {
  return (world.document.body.textContent ?? '').replace(/\s+/g, ' ');
}

async function unsentWorld(): Promise<World> {
  return desktopWorld({
    meta: syncedMeta,
    path: SIGN_OUT,
    folder: '/home/ana/notes',
    files: { '10-19/page-1.md': fileText(1) },
    owned: { '10-19/page-1.md': fileText(1) },
    seed: async (store) => {
      await store.putRows('pages', [page(1)]);
      await store.putOutbox(entry(1));
      await store.putOutbox(entry(2, { state: 'held', held: { reason: 'stale_version' } }));
    },
  });
}

describe('the sign-out screen', () => {
  it('lists the changes not sent and the folder files that signing out would erase', async () => {
    const world = await unsentWorld();
    expect(world.document.querySelector('h1')?.textContent?.trim()).toBe('Sign Out');
    expect(text(world)).toContain('2 changes have not reached the platform and will be lost.');
    expect(text(world)).toContain('1 file in your Markdown folder is erased too.');
    const rows = [...world.document.querySelectorAll('[aria-label="Changes not sent"] li')];
    expect(rows).toHaveLength(2);
  });

  it('starts on the way to review them first', async () => {
    const world = await unsentWorld();
    const review = world.document.querySelector('a[href="/offline/reconnect"][autofocus]');
    expect(review?.textContent?.trim()).toBe('Review them first');
    expect(world.document.activeElement).toBe(review);
  });

  it('says nothing is lost when everything was sent', async () => {
    const world = await desktopWorld({ meta: syncedMeta, path: SIGN_OUT });
    expect(text(world)).not.toContain('will be lost');
    expect(world.document.querySelector('a[href="/offline/reconnect"][autofocus]')).toBeNull();
    expect(text(world)).toContain("Signing out erases this computer's copy.");
  });

  it('erases nothing when the person keeps working, and goes back', async () => {
    const world = await unsentWorld();
    submit(world, 'form[data-command="back"]');
    await world.desktop.settled();
    expect(callsOf(world, 'surface_back')).toEqual([[]]);
    expect(await world.store.listOutbox()).toHaveLength(2);
    expect(await world.store.getRow('pages', idOf(1))).not.toBeNull();
    expect(world.bridge.folder.files.has('10-19/page-1.md')).toBe(true);
  });
});

describe('confirming the sign-out', () => {
  it('erases the copy and the folder files, then tells the shell to sign out', async () => {
    const world = await unsentWorld();
    const seenAtFinish: number[] = [];
    Object.assign(world.bridge.surface, {
      signOutFinish: async () => {
        seenAtFinish.push((await world.store.listOutbox()).length);
        world.bridge.calls.push(['sign_out_finish']);
      },
    });
    submit(world, confirm);
    await world.desktop.settled();
    expect(seenAtFinish).toEqual([0]);
    expect(await world.store.getRow('pages', idOf(1))).toBeNull();
    expect(world.bridge.folder.files.has('10-19/page-1.md')).toBe(false);
    expect((await world.store.getMeta())?.signedOut).toBe(true);
    expect(outcomeOf(world, confirm)).toBe('Signed out. This copy was erased from this computer.');
  });

  it('does not sync the copy back at once with the sign-in the shell is still forgetting', async () => {
    const world = await unsentWorld();
    submit(world, confirm);
    await world.desktop.settled();
    const before = world.bridge.requests.length;
    await hear(world, { kind: 'sync' });
    world.window.dispatchEvent(new world.window.Event('online'));
    await world.desktop.settled();
    expect(world.bridge.requests.length).toBe(before);
    expect(statusText(world)).toBe('Sign in again to sync this copy.');
  });

  it('starts a new copy once the person signs in again on the live page', async () => {
    const world = await unsentWorld();
    submit(world, confirm);
    await world.desktop.settled();
    world.bridge.answer = platform();
    world.clock.at = new Date(world.clock.at.getTime() + 61_000);
    await hear(world, { kind: 'tick' });
    const registered = world.bridge.requests.filter((request) =>
      request.path.endsWith('/replicas'),
    );
    expect(registered).toHaveLength(1);
    expect(statusText(world)).toBe('Up to date as of 9:59 AM');
  });
});
