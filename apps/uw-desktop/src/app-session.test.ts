import { describe, expect, it } from 'vitest';
import { requestReplicaHoldCommandSchema } from '@uw/contracts';
import { entry, idOf, page, replicaId } from '@uw/sync-client/testing/rows';
import { SETTINGS_PATH } from './screens/paths.ts';
import { bodyOf, platform, syncedMeta } from './testing/replies.ts';
import { desktopWorld, outcomeOf, statusText, submit } from './testing/world.ts';

const holdForm = 'form[data-command="request_replica_hold"]';

function fill(document: Document, area: string, reason: string): void {
  const select = document.querySelector<HTMLSelectElement>(`${holdForm} select[name="area"]`);
  const text = document.querySelector<HTMLTextAreaElement>(`${holdForm} textarea[name="reason"]`);
  if (select === null || text === null) throw new Error('no hold form');
  select.value = area;
  text.value = reason;
}

describe('signing out of the desktop', () => {
  it('forgets the sign-in, erases the copy and asks for a sign-in again', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      path: SETTINGS_PATH,
      seed: async (store) => {
        await store.putRows('pages', [page(1)]);
        await store.putOutbox(entry(1));
      },
    });
    submit(world, 'form[data-command="sign_out"]');
    await world.desktop.settled();
    expect(world.bridge.calls).toEqual(['sign_out']);
    expect(await world.store.getRow('pages', idOf(1))).toBeNull();
    expect(await world.store.listOutbox()).toEqual([]);
    expect((await world.store.getMeta())?.signedOut).toBe(true);
    expect(statusText(world)).toBe('Sign in again to sync this copy.');
    expect(outcomeOf(world, 'form[data-command="sign_out"]')).toBe(
      'Signed out. This copy was erased from this computer.',
    );
    expect(world.document.querySelector('form[data-command="sign_in"]')).not.toBeNull();
  });
});

describe('signing in from the settings screen', () => {
  it('runs the sign-in of the shell, then syncs', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      path: SETTINGS_PATH,
      state: 'signed_out',
      answer: () => ({ status: 401, json: null }),
    });
    world.bridge.answer = platform();
    submit(world, 'form[data-command="sign_in"]');
    await world.desktop.settled();
    expect(world.bridge.calls).toEqual(['sign_in']);
    expect(statusText(world)).toBe('Up to date as of 2026-12-08 09:59 UTC');
    expect(outcomeOf(world, 'form[data-command="sign_out"]')).toBe('');
  });

  it('says in plain words when the sign-in did not finish', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      path: SETTINGS_PATH,
      state: 'signed_out',
    });
    world.bridge.signIn = async () => {
      throw 'transfer_failed';
    };
    submit(world, 'form[data-command="sign_in"]');
    await world.desktop.settled();
    expect(outcomeOf(world, 'form[data-command="sign_in"]')).toBe(
      'The sign-in did not finish. Try again.',
    );
  });
});

describe('asking for a sensitive area from the app', () => {
  it('sends the request for this computer through the shell and says what happens next', async () => {
    const world = await desktopWorld({ meta: syncedMeta, path: SETTINGS_PATH, answer: platform() });
    fill(world.document, '70-79', 'Translation checks while travelling');
    submit(world, holdForm);
    await world.desktop.settled();
    const sent = world.bridge.requests.find((request) =>
      request.path.endsWith('request_replica_hold'),
    );
    expect(sent?.path).toBe('/api/sync/commands/request_replica_hold');
    const body = requestReplicaHoldCommandSchema.parse(bodyOf(sent));
    expect(body).toMatchObject({
      replicaId,
      area: '70-79',
      reason: 'Translation checks while travelling',
    });
    expect(outcomeOf(world, holdForm)).toBe(
      'Asked. An admin of that area decides, and the area arrives with the next sync after they agree.',
    );
  });

  it('shows the closed-set reason the platform refuses with, on the form', async () => {
    const world = await desktopWorld({ meta: syncedMeta, path: SETTINGS_PATH });
    world.bridge.answer = () => ({
      status: 403,
      json: { status: 'error', reason: 'not_permitted' },
    });
    fill(world.document, '60-69', 'Needed');
    submit(world, holdForm);
    await world.desktop.settled();
    expect(outcomeOf(world, holdForm)).toBe('Not permitted');
  });
});

describe('a request for a sensitive area that cannot be sent', () => {
  it('asks for a sign-in or a connection when the platform cannot take the request', async () => {
    const world = await desktopWorld({ meta: syncedMeta, path: SETTINGS_PATH });
    fill(world.document, '60-69', 'Needed');
    submit(world, holdForm);
    await world.desktop.settled();
    expect(outcomeOf(world, holdForm)).toBe(
      'This needs a connection. Try again when you are back online.',
    );
    world.bridge.answer = () => ({ status: 401, json: null });
    submit(world, holdForm);
    await world.desktop.settled();
    expect(outcomeOf(world, holdForm)).toBe('Sign in again to ask.');
  });

  it('refuses a blank reason before it sends anything', async () => {
    const world = await desktopWorld({ meta: syncedMeta, path: SETTINGS_PATH, answer: platform() });
    const before = world.bridge.requests.length;
    fill(world.document, '60-69', '   ');
    submit(world, holdForm);
    await world.desktop.settled();
    expect(world.bridge.requests.length).toBe(before);
    expect(outcomeOf(world, holdForm)).toBe('Say why this computer needs the area.');
  });
});

describe('desktop controls in plain words', () => {
  it('says a control that does nothing on this computer belongs to the browser', async () => {
    const world = await desktopWorld({ meta: syncedMeta, path: SETTINGS_PATH });
    const form = world.document.querySelector('form[data-command="sign_out"]');
    form?.setAttribute('data-command', 'launch_rocket');
    submit(world, 'form[data-command="launch_rocket"]');
    await world.desktop.settled();
    expect(outcomeOf(world, 'form[data-command="launch_rocket"]')).toBe(
      'This does not work in the desktop app. Open the platform in your browser for it.',
    );
  });
});
