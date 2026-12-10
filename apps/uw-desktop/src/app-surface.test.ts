import { describe, expect, it } from 'vitest';
import { idOf, page } from '@uw/sync-client/testing/rows';
import { SETTINGS_PATH } from './screens/paths.ts';
import { platform, syncedMeta } from './testing/replies.ts';
import { callsOf, click, desktopWorld, hear, statusText, type World } from './testing/world.ts';

const day = 86_400_000;

function heading(world: World): string {
  return world.document.querySelector('h1')?.textContent?.trim() ?? '';
}

function type(world: World, selector: string, value: string): void {
  const field = world.document.querySelector<HTMLTextAreaElement>(selector);
  if (field === null) throw new Error(`no field matches ${selector}`);
  field.value = value;
  field.dispatchEvent(new world.window.Event('input', { bubbles: true }));
}

async function goLiveDiscarding(world: World): Promise<void> {
  click(world, '[data-sync-action] [data-desktop-action="go_live"]');
  await world.desktop.settled();
  expect(callsOf(world, 'surface_show_live')).toEqual([]);
  click(world, '[data-sync-action] [data-desktop-action="discard_leave"]');
  await world.desktop.settled();
}

describe('the copy and the shell agree on what is drawn', () => {
  it('tells the shell it listens once its first screen is drawn', async () => {
    const world = await desktopWorld({ meta: syncedMeta });
    expect(callsOf(world, 'surface_listening')).toEqual([[]]);
    expect(heading(world)).toBe('On This Device');
  });

  it('draws the path the shell asks for, then answers that it is drawn', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      seed: async (store) => store.putRows('pages', [page(1)]),
    });
    await hear(world, { kind: 'draw', path: `/pages/${idOf(1)}?tab=a` });
    expect(heading(world)).toBe('Page 1');
    expect(world.window.location.pathname).toBe(`/pages/${idOf(1)}`);
    expect(callsOf(world, 'surface_drawn')).toEqual([[`/pages/${idOf(1)}?tab=a`]]);
  });

  it('answers a draw of the log out path with the sign-out screen', async () => {
    const world = await desktopWorld({ meta: syncedMeta });
    await hear(world, { kind: 'draw', path: '/desktop/sign-out' });
    expect(heading(world)).toBe('Sign Out');
    expect(callsOf(world, 'surface_drawn')).toEqual([['/desktop/sign-out']]);
  });

  it('draws the signing-in screen, and says so when the sign-in did not finish', async () => {
    const world = await desktopWorld({ meta: syncedMeta });
    await hear(world, { kind: 'draw', path: '/desktop/signing-in' });
    expect(heading(world)).toBe('Signing In');
    expect(world.document.body.textContent).toContain('Finish signing in in your browser');
    await hear(world, { kind: 'sign_in_failed' });
    expect(world.document.body.textContent).toContain('The sign-in did not finish.');
    expect(world.document.querySelector('form[data-command="sign_in"]')).not.toBeNull();
  });

  it('ignores a message it does not know', async () => {
    const world = await desktopWorld({ meta: syncedMeta });
    const before = world.document.body.innerHTML;
    world.bridge.emit({ kind: 'launch' } as never);
    await world.desktop.settled();
    expect(world.document.body.innerHTML).toBe(before);
  });
});

describe('moves inside the copy', () => {
  it('reports each move inside the copy, so the return to live opens the page shown', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      seed: async (store) => store.putRows('pages', [page(1)]),
    });
    await hear(world, { kind: 'draw', path: '/wiki' });
    click(world, `main a[href="/pages/${idOf(1)}"]`);
    await world.desktop.settled();
    expect(heading(world)).toBe('Page 1');
    await hear(world, { kind: 'sync' });
    world.window.history.back();
    await new Promise((resolve) => world.window.addEventListener('popstate', resolve));
    await world.desktop.settled();
    expect(callsOf(world, 'surface_drawn')).toEqual([['/wiki'], [`/pages/${idOf(1)}`], ['/wiki']]);
  });
});

describe('a draw that races other drawing', () => {
  it('still draws the path asked for when a redraw overtakes the draw, then answers it', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      seed: async (store) => store.putRows('pages', [page(1)]),
    });
    world.bridge.emit({ kind: 'draw', path: `/pages/${idOf(1)}` });
    void world.desktop.router.redraw();
    await world.desktop.settled();
    expect(heading(world)).toBe('Page 1');
    expect(world.window.location.pathname).toBe(`/pages/${idOf(1)}`);
    expect(callsOf(world, 'surface_drawn')).toEqual([[`/pages/${idOf(1)}`]]);
  });

  it('still draws the path asked for when a sync that ends offline redraws during the draw', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      seed: async (store) => store.putRows('pages', [page(1)]),
    });
    const given = world.bridge.platformFetch;
    const gate: { open: () => void } = { open: () => undefined };
    const held = new Promise<void>((open) => {
      gate.open = open;
    });
    Object.assign(world.bridge, {
      platformFetch: async (request: Parameters<typeof given>[0]) => {
        await held;
        return given(request);
      },
    });
    world.bridge.emit({ kind: 'sync' });
    await new Promise((later) => setTimeout(later, 20));
    world.bridge.emit({ kind: 'draw', path: `/pages/${idOf(1)}` });
    gate.open();
    await world.desktop.settled();
    expect(heading(world)).toBe('Page 1');
    expect(callsOf(world, 'surface_drawn')).toEqual([[`/pages/${idOf(1)}`]]);
  });

  it('answers only the draw it shows when a second draw follows at once', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      seed: async (store) => store.putRows('pages', [page(1), page(2)]),
    });
    world.bridge.emit({ kind: 'draw', path: `/pages/${idOf(1)}` });
    world.bridge.emit({ kind: 'draw', path: `/pages/${idOf(2)}` });
    await world.desktop.settled();
    expect(heading(world)).toBe('Page 2');
    expect(callsOf(world, 'surface_drawn')).toEqual([[`/pages/${idOf(2)}`]]);
  });
});

describe('unsaved input in the copy', () => {
  it('is reported to the shell, and cleared when the field is back to what it was', async () => {
    const world = await desktopWorld({ meta: syncedMeta, path: SETTINGS_PATH });
    const reason = 'form[data-command="request_replica_hold"] textarea[name="reason"]';
    type(world, reason, 'Travel');
    type(world, reason, 'Travel notes');
    type(world, reason, '');
    expect(callsOf(world, 'surface_dirty')).toEqual([[true], [false]]);
  });

  it('counts a choice in a list only when it differs from the first one shown', async () => {
    const world = await desktopWorld({ meta: syncedMeta, path: SETTINGS_PATH });
    const area = world.document.querySelector<HTMLSelectElement>('select[name="area"]');
    if (area === null) throw new Error('no area list');
    area.value = '70-79';
    area.dispatchEvent(new world.window.Event('change', { bubbles: true }));
    area.value = '60-69';
    area.dispatchEvent(new world.window.Event('change', { bubbles: true }));
    expect(callsOf(world, 'surface_dirty')).toEqual([[true], [false]]);
  });

  it('is cleared when a new screen is drawn', async () => {
    const world = await desktopWorld({ meta: syncedMeta, path: SETTINGS_PATH });
    type(world, 'form[data-command="request_replica_hold"] textarea[name="reason"]', 'Travel');
    await world.desktop.router.go('/wiki');
    expect(callsOf(world, 'surface_dirty')).toEqual([[true], [false]]);
  });
});

describe('the tick of the shell', () => {
  it('seals an expired copy even when the timers of a hidden page stop', async () => {
    const world = await desktopWorld({
      meta: { ...syncedMeta, lastSyncedAt: '2026-11-09T09:00:00.000Z' },
      seed: async (store) => store.putRows('pages', [page(1)]),
    });
    world.clock.at = new Date(world.clock.at.getTime() + 2 * day);
    await hear(world, { kind: 'tick' });
    expect(await world.store.getRow('pages', idOf(1))).toBeNull();
  });

  it('purges a sensitive area whose hold ended', async () => {
    const holds = [{ area: '60-69' as const, until: '2026-12-08T12:00:00.000Z' }];
    const world = await desktopWorld({
      meta: { ...syncedMeta, held: ['10-19', '60-69'], holds },
      seed: async (store) => store.putRows('pages', [page(1, { jdArea: '60-69' })]),
    });
    world.clock.at = new Date(world.clock.at.getTime() + day);
    await hear(world, { kind: 'tick' });
    expect(await world.store.getRow('pages', idOf(1))).toBeNull();
  });

  it('syncs when a sync is due, and not before', async () => {
    const world = await desktopWorld({ meta: syncedMeta, answer: platform() });
    const before = world.bridge.requests.length;
    world.clock.at = new Date(world.clock.at.getTime() + 60_000);
    await hear(world, { kind: 'tick' });
    expect(world.bridge.requests.length).toBe(before);
    world.clock.at = new Date(world.clock.at.getTime() + 240_000);
    await hear(world, { kind: 'tick' });
    expect(world.bridge.requests.length).toBe(before + 1);
  });

  it('tries again each minute while the platform cannot be reached', async () => {
    const world = await desktopWorld({ meta: syncedMeta });
    const before = world.bridge.requests.length;
    world.clock.at = new Date(world.clock.at.getTime() + 60_000);
    await hear(world, { kind: 'tick' });
    expect(world.bridge.requests.length).toBe(before + 1);
  });
});

describe('the platform answering again', () => {
  it.each(['reachable', 'sync'] as const)('syncs at once on %s', async (kind) => {
    const world = await desktopWorld({ meta: syncedMeta });
    world.bridge.answer = platform();
    const before = world.bridge.requests.length;
    await hear(world, { kind });
    expect(world.bridge.requests.length).toBe(before + 1);
  });
});

describe('the platform answering while the copy holds unsaved input', () => {
  const reason = 'form[data-command="request_replica_hold"] textarea[name="reason"]';

  it('offers the way back to the live page instead of leaving by itself', async () => {
    const world = await desktopWorld({ meta: syncedMeta, path: SETTINGS_PATH });
    type(world, reason, 'Travel');
    world.bridge.answer = platform();
    await hear(world, { kind: 'reachable' });
    expect(statusText(world)).toBe('Back online');
    const action = world.document.querySelector('[data-sync-action] [data-desktop-action]');
    expect(action?.getAttribute('data-desktop-action')).toBe('go_live');
    expect(action?.textContent?.trim()).toBe('Go to the live page');
    await goLiveDiscarding(world);
    expect(callsOf(world, 'surface_show_live')).toEqual([['/']]);
  });

  it('goes to the live page of the copy page being edited', async () => {
    const path = `/pages/${idOf(1)}/edit`;
    const world = await desktopWorld({
      meta: syncedMeta,
      path,
      seed: async (store) => store.putRows('pages', [page(1)]),
    });
    type(world, 'form textarea', 'New words');
    world.bridge.answer = platform();
    await hear(world, { kind: 'reachable' });
    await goLiveDiscarding(world);
    expect(callsOf(world, 'surface_show_live')).toEqual([[path]]);
  });

  it('says nothing of it while the input is clean', async () => {
    const world = await desktopWorld({ meta: syncedMeta, path: SETTINGS_PATH });
    world.bridge.answer = platform();
    await hear(world, { kind: 'reachable' });
    expect(statusText(world)).not.toBe('Back online');
    type(world, reason, 'Travel');
    await world.desktop.settled();
    expect(statusText(world)).toBe('Back online');
  });

  it('drops the offer once a sync finds the platform gone again', async () => {
    const world = await desktopWorld({ meta: syncedMeta, path: SETTINGS_PATH });
    type(world, reason, 'Travel');
    world.bridge.answer = platform();
    await hear(world, { kind: 'reachable' });
    world.bridge.answer = () => 'network';
    await hear(world, { kind: 'sync' });
    expect(statusText(world)).toBe('Offline. Nothing waits to be sent.');
  });
});

describe('what the copy tells the shell', () => {
  it('reports how each sync ended', async () => {
    const world = await desktopWorld({ meta: syncedMeta });
    world.bridge.answer = platform();
    await hear(world, { kind: 'sync' });
    expect(world.bridge.reports).toEqual(['offline', 'synced']);
  });

  it('publishes the status for the live page, once for each change', async () => {
    const world = await desktopWorld({ meta: syncedMeta });
    expect(world.bridge.views.at(-1)).toEqual({
      kind: 'sync_failed',
      at: Date.parse('2026-12-08T10:00:00.000Z'),
      count: 30,
      action: 'try_now',
    });
    world.bridge.answer = platform();
    await hear(world, { kind: 'sync' });
    expect(world.bridge.views.at(-1)).toEqual({
      kind: 'up_to_date',
      at: Date.parse('2026-12-08T09:59:00.000Z'),
      count: 0,
      action: 'none',
    });
    const seen = world.bridge.views.map((view) => JSON.stringify(view));
    expect(seen.filter((view, index) => view === seen[index - 1])).toEqual([]);
  });

  it('publishes changes that need review with the way to them', async () => {
    const { entry } = await import('@uw/sync-client/testing/rows');
    const world = await desktopWorld({
      meta: syncedMeta,
      seed: async (store) => store.putOutbox(entry(1, { state: 'held' })),
    });
    expect(world.bridge.views.at(-1)).toMatchObject({
      kind: 'conflicts',
      count: 1,
      action: 'review',
    });
  });

  it('publishes a sign-in the copy needs', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      answer: () => ({ status: 401, json: null }),
    });
    expect(world.bridge.views.at(-1)).toMatchObject({ kind: 'sign_in', action: 'sign_in' });
  });
});

describe('links from a desktop screen', () => {
  it('ask the shell for the live page, and draw the copy of it underneath', async () => {
    const world = await desktopWorld({ meta: syncedMeta, path: SETTINGS_PATH });
    click(world, 'nav[aria-label="Main"] a[href="/wiki"]');
    await world.desktop.settled();
    expect(callsOf(world, 'surface_show_live')).toEqual([['/wiki']]);
    expect(heading(world)).toBe('Pages');
  });

  it('stay in the copy from a copy screen', async () => {
    const world = await desktopWorld({ meta: syncedMeta });
    click(world, 'nav[aria-label="Main"] a[href="/wiki"]');
    await world.desktop.settled();
    expect(callsOf(world, 'surface_show_live')).toEqual([]);
  });
});
