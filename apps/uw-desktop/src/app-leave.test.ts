import { describe, expect, it } from 'vitest';
import { idOf, page } from '@uw/sync-client/testing/rows';
import { SETTINGS_PATH } from './screens/paths.ts';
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
const back = 'main form[data-command="back"]';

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

function heading(world: World): string {
  return world.document.querySelector('h1')?.textContent?.trim() ?? '';
}

async function press(world: World, selector: string): Promise<void> {
  click(world, selector);
  await world.desktop.settled();
}

async function typedOnSettings(): Promise<World> {
  const world = await desktopWorld({ meta: syncedMeta, path: SETTINGS_PATH });
  type(world, reason, 'Travel');
  return world;
}

describe('leaving a copy screen that holds unsaved text', () => {
  it('asks first on Back, and goes back only on Discard and go back', async () => {
    const world = await typedOnSettings();
    submit(world, back);
    await world.desktop.settled();
    expect(callsOf(world, 'surface_back')).toEqual([]);
    expect(statusText(world)).toBe('Your unsaved text is lost if you go back now.');
    expect(actionText(world)).toBe('Keep editing Discard and go back');
    expect(valueOf(world, reason)).toBe('Travel');
    await press(world, discard);
    expect(callsOf(world, 'surface_back')).toEqual([[]]);
    expect(callsOf(world, 'surface_dirty').at(-1)).toEqual([false]);
  });

  it('keeps the text and stays on Keep editing after Back', async () => {
    const world = await typedOnSettings();
    submit(world, back);
    await world.desktop.settled();
    await press(world, keepEditing);
    expect(callsOf(world, 'surface_back')).toEqual([]);
    expect(valueOf(world, reason)).toBe('Travel');
    expect(world.document.activeElement?.getAttribute('name')).toBe('reason');
  });

  it('asks first on a link that leaves the screen for the live page', async () => {
    const world = await typedOnSettings();
    await press(world, 'a[href="/"]');
    expect(callsOf(world, 'surface_show_live')).toEqual([]);
    expect(heading(world)).toBe('Settings');
    expect(statusText(world)).toBe('Your unsaved text is lost if you leave this screen now.');
    expect(actionText(world)).toBe('Keep editing Discard and leave');
    await press(world, discard);
    expect(callsOf(world, 'surface_show_live')).toEqual([['/']]);
    expect(world.window.location.pathname).toBe('/');
  });
});

describe('Back on a screen reached inside the copy', () => {
  it('returns to the copy page the person came from', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      seed: async (store) => store.putRows('pages', [page(1)]),
    });
    await hear(world, { kind: 'draw', path: `/pages/${idOf(1)}` });
    await press(world, 'a[href="/offline/reconnect"]');
    submit(world, back);
    await world.desktop.settled();
    expect(callsOf(world, 'surface_back')).toEqual([]);
    expect(heading(world)).toBe('Page 1');
  });
});

describe('the way back to the live page when the platform did not answer', () => {
  it('is hidden when only a proxy in front of the platform answers', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      answer: () => ({ status: 502, json: null }),
    });
    await hear(world, { kind: 'draw', path: SETTINGS_PATH });
    expect(world.document.querySelector(goLive)).toBeNull();
  });

  it('is hidden again when the platform answers the shell, then a sync meets a proxy error', async () => {
    const world = await typedOnSettings();
    world.bridge.answer = platform();
    await hear(world, { kind: 'reachable' });
    world.bridge.answer = () => ({ status: 502, json: null });
    await hear(world, { kind: 'sync' });
    expect(world.document.querySelector(goLive)).toBeNull();
    expect(statusText(world)).not.toBe('Back online');
  });

  it('still asks, then goes live, once the shell found the platform but a sync is signed out', async () => {
    const world = await typedOnSettings();
    world.bridge.answer = platform();
    await hear(world, { kind: 'reachable' });
    world.bridge.answer = () => ({ status: 401, json: null });
    await hear(world, { kind: 'sync' });
    expect(statusText(world)).toBe('Back online');
    await press(world, goLive);
    expect(statusText(world)).toBe('Your unsaved text is lost if you go to the live page now.');
    await press(world, discard);
    expect(callsOf(world, 'surface_show_live')).toEqual([['/']]);
  });

  it('follows the unsaved text when the shell found the platform but a sync is signed out', async () => {
    const world = await typedOnSettings();
    world.bridge.answer = platform();
    await hear(world, { kind: 'reachable' });
    world.bridge.answer = () => ({ status: 401, json: null });
    await hear(world, { kind: 'sync' });
    type(world, reason, '');
    await world.desktop.settled();
    expect(statusText(world)).not.toBe('Back online');
    expect(actionText(world)).toContain('Go to the live page');
  });
});
