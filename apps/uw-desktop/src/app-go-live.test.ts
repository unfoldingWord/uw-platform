import { describe, expect, it } from 'vitest';
import { idOf, page } from '@uw/sync-client/testing/rows';
import { SETTINGS_PATH, SIGN_OUT_PATH } from './screens/paths.ts';
import { platform, syncedMeta } from './testing/replies.ts';
import {
  callsOf,
  click,
  desktopWorld,
  hear,
  statusText,
  submit,
  type World,
} from './testing/world.ts';

const reason = 'form[data-command="request_replica_hold"] textarea[name="reason"]';
const goLive = '[data-sync-action] [data-desktop-action="go_live"]';
const keepEditing = '[data-sync-action] [data-desktop-action="keep_editing"]';
const discard = '[data-sync-action] [data-desktop-action="discard_leave"]';

function type(world: World, selector: string, value: string): void {
  const field = world.document.querySelector<HTMLTextAreaElement>(selector);
  if (field === null) throw new Error(`no field matches ${selector}`);
  field.value = value;
  field.dispatchEvent(new world.window.Event('input', { bubbles: true }));
}

function valueOf(world: World, selector: string): string {
  return world.document.querySelector<HTMLTextAreaElement>(selector)?.value ?? '';
}

function actionText(world: World): string {
  const action = world.document.querySelector('[data-sync-action]');
  return (action?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

async function press(world: World, selector: string): Promise<void> {
  click(world, selector);
  await world.desktop.settled();
}

async function backOnlineWhileTyping(): Promise<World> {
  const world = await desktopWorld({ meta: syncedMeta, path: SETTINGS_PATH });
  type(world, reason, 'Travel');
  world.bridge.answer = platform();
  await hear(world, { kind: 'reachable' });
  return world;
}

describe('going to the live page while the copy holds unsaved text', () => {
  it('asks first, and does not leave the copy on the first press', async () => {
    const world = await backOnlineWhileTyping();
    await press(world, goLive);
    expect(callsOf(world, 'surface_show_live')).toEqual([]);
    expect(statusText(world)).toBe('Your unsaved text is lost if you go to the live page now.');
    expect(actionText(world)).toBe('Keep editing Discard and go live');
    expect(world.document.activeElement?.getAttribute('data-desktop-action')).toBe('keep_editing');
    expect(valueOf(world, reason)).toBe('Travel');
  });

  it('keeps the text and the copy on Keep editing, and returns to the field', async () => {
    const world = await backOnlineWhileTyping();
    await press(world, goLive);
    await press(world, keepEditing);
    expect(callsOf(world, 'surface_show_live')).toEqual([]);
    expect(valueOf(world, reason)).toBe('Travel');
    expect(statusText(world)).toBe('Back online');
    expect(world.document.activeElement?.getAttribute('name')).toBe('reason');
  });

  it('goes live and lets the text go on Discard and go live', async () => {
    const world = await backOnlineWhileTyping();
    await press(world, goLive);
    await press(world, discard);
    expect(callsOf(world, 'surface_show_live')).toEqual([['/']]);
    expect(valueOf(world, reason)).toBe('');
    expect(callsOf(world, 'surface_dirty').at(-1)).toEqual([false]);
  });

  it('goes live at once when nothing is unsaved', async () => {
    const world = await desktopWorld({ meta: syncedMeta, path: SETTINGS_PATH });
    world.bridge.answer = platform();
    await hear(world, { kind: 'sync' });
    await press(world, goLive);
    expect(callsOf(world, 'surface_show_live')).toEqual([['/']]);
  });
});

describe('the way back to the live page from a copy screen', () => {
  it('is offered on Settings opened from the live page once the platform answers', async () => {
    const world = await desktopWorld({ meta: syncedMeta, answer: platform() });
    await hear(world, { kind: 'draw', path: SETTINGS_PATH });
    expect(actionText(world)).toBe('Go to the live page');
    expect(statusText(world)).toBe('Up to date as of 9:59 AM');
  });

  it('is offered on Reconnect Review, which also has a Back like Settings', async () => {
    const world = await desktopWorld({ meta: syncedMeta, answer: platform() });
    await hear(world, { kind: 'draw', path: '/offline/reconnect' });
    expect(actionText(world)).toBe('Go to the live page');
    const back = world.document.querySelector('main form[data-command="back"]');
    expect(back?.textContent?.trim()).toBe('Back');
    submit(world, 'main form[data-command="back"]');
    await world.desktop.settled();
    expect(callsOf(world, 'surface_back')).toEqual([[]]);
    await press(world, goLive);
    expect(callsOf(world, 'surface_show_live')).toEqual([['/']]);
  });

  it('is offered on the copy page shown after Keep working on the sign-out screen', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      answer: platform(),
      seed: async (store) => store.putRows('pages', [page(1)]),
    });
    await hear(world, { kind: 'draw', path: SIGN_OUT_PATH });
    await hear(world, { kind: 'draw', path: `/pages/${idOf(1)}` });
    expect(actionText(world)).toBe('Go to the live page');
    await press(world, goLive);
    expect(callsOf(world, 'surface_show_live')).toEqual([[`/pages/${idOf(1)}`]]);
  });

  it('is hidden while the platform cannot be reached', async () => {
    const world = await desktopWorld({ meta: syncedMeta });
    await hear(world, { kind: 'draw', path: '/offline/reconnect' });
    expect(world.document.querySelector(goLive)).toBeNull();
    expect(statusText(world)).toBe('Offline. Nothing waits to be sent.');
  });

  it('is hidden again when the platform goes away after a draw', async () => {
    const world = await desktopWorld({ meta: syncedMeta, answer: platform() });
    world.bridge.answer = () => 'network';
    await hear(world, { kind: 'draw', path: SETTINGS_PATH });
    expect(world.document.querySelector(goLive)).toBeNull();
  });
});

describe('the account card of the copy', () => {
  function role(world: World): string {
    const shown = world.document.querySelector(
      'button[popovertarget="account-menu"] .text-side-text-3',
    );
    return shown?.textContent ?? '';
  }

  it('says what the status line says, and follows it when a sync changes it', async () => {
    const world = await desktopWorld({ meta: syncedMeta, path: SETTINGS_PATH });
    expect(role(world)).toBe('Offline. Nothing waits to be sent.');
    world.bridge.answer = platform();
    await hear(world, { kind: 'sync' });
    expect(statusText(world)).toBe('Up to date as of 9:59 AM');
    expect(role(world)).toBe('Up to date as of 9:59 AM');
    const menu = world.document.querySelector('#account-menu p:last-of-type');
    expect(menu?.textContent).toBe('Up to date as of 9:59 AM');
  });
});
