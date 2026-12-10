import { describe, expect, it } from 'vitest';
import { category, idOf, page } from '@uw/sync-client/testing/rows';
import { syncedMeta } from './testing/replies.ts';
import { desktopWorld, outcomeOf, submit } from './testing/world.ts';

const newPage = 'form[data-offline-command="create_page"]';

describe('offline forms on the desktop', () => {
  it('saves a new page on this computer, asks for a sync and goes on inside the window', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      path: '/offline/new-page',
      seed: async (store) => {
        await store.putRows('pages', [page(1)]);
        await store.putRows('jd_categories', [category('11')]);
      },
    });
    const title = world.document.querySelector<HTMLInputElement>(`${newPage} input[name="title"]`);
    if (title === null) throw new Error('no title field');
    title.value = 'Field notes';
    const before = world.bridge.requests.length;
    submit(world, newPage);
    await world.desktop.settled();
    const outbox = await world.store.listOutbox();
    expect(outbox.map((entry) => entry.command)).toEqual(['create_page']);
    expect(world.bridge.requests.length).toBeGreaterThan(before);
    expect(world.window.location.pathname).toBe('/offline/reconnect');
    expect(world.document.querySelector('h1')?.textContent?.trim()).toBe('Reconnect Review');
  });

  it('shows the refusal in place when a form cannot be kept offline', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      path: '/offline/new-page',
      seed: async (store) => store.putRows('jd_categories', [category('11')]),
    });
    const form = world.document.querySelector(newPage);
    form?.setAttribute('data-endpoint', '/api/agents/commands');
    const title = form?.querySelector<HTMLInputElement>('input[name="title"]');
    if (title !== null && title !== undefined) title.value = 'Field notes';
    submit(world, newPage);
    await world.desktop.settled();
    expect(outcomeOf(world, newPage)).toBe('Malformed command');
    expect(await world.store.listOutbox()).toEqual([]);
  });
});

describe('an offline save while a sync is sending', () => {
  it('waits for the sync to finish before it records the change', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      path: '/offline/new-page',
      seed: async (store) => store.putRows('jd_categories', [category('11')]),
    });
    let release = (): void => undefined;
    const sending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const answer = world.bridge.platformFetch;
    Object.assign(world.bridge, {
      platformFetch: async (request: Parameters<typeof answer>[0]) => {
        await sending;
        return answer(request);
      },
    });
    world.bridge.emit({ kind: 'sync' });
    const title = world.document.querySelector<HTMLInputElement>(`${newPage} input[name="title"]`);
    if (title === null) throw new Error('no title field');
    title.value = 'Field notes';
    submit(world, newPage);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await world.store.listOutbox()).toEqual([]);
    release();
    await world.desktop.settled();
    expect((await world.store.listOutbox()).map((entry) => entry.command)).toEqual(['create_page']);
  });
});

describe('forms that are not offline commands', () => {
  it('keeps the search of the top bar inside the window', async () => {
    const world = await desktopWorld({ meta: syncedMeta, path: '/wiki' });
    const form = world.document.querySelector<HTMLFormElement>('form[role="search"]');
    const query = form?.querySelector<HTMLInputElement>('input[name="q"]');
    if (form === null || form === undefined || query === null || query === undefined) {
      throw new Error('no search form');
    }
    query.value = 'field guide';
    const event = new world.window.Event('submit', { bubbles: true, cancelable: true });
    form.dispatchEvent(event);
    await world.desktop.settled();
    expect(event.defaultPrevented).toBe(true);
    expect(world.window.location.pathname).toBe('/search');
    expect(world.window.location.search).toBe('?q=field+guide');
    expect(world.document.querySelector('h1')?.textContent?.trim()).toBe('Needs A Connection');
  });

  it('never lets an unknown form leave the window', async () => {
    const world = await desktopWorld({ meta: syncedMeta, path: '/wiki' });
    const form = world.document.createElement('form');
    form.setAttribute('method', 'post');
    form.setAttribute('action', '/api/agents/commands/run');
    world.document.body.append(form);
    const event = new world.window.Event('submit', { bubbles: true, cancelable: true });
    form.dispatchEvent(event);
    await world.desktop.settled();
    expect(event.defaultPrevented).toBe(true);
    expect(world.window.location.pathname).toBe('/wiki');
  });
});

describe('a page in a sensitive area this computer holds', () => {
  const holds = [{ area: '60-69' as const, until: '2026-12-20T23:59:59.000Z' }];
  const meta = { ...syncedMeta, held: ['10-19' as const, '60-69' as const], holds };

  it('offers no offline edit and says its edit needs a connection', async () => {
    const world = await desktopWorld({
      meta,
      path: `/pages/${idOf(1)}`,
      seed: async (store) => store.putRows('pages', [page(1, { jdArea: '60-69' })]),
    });
    const words = world.document.body.textContent ?? '';
    expect(words).not.toContain('Edit offline');
    expect(world.document.querySelector('form[data-offline-command]')).toBeNull();
    expect(words).toContain('Changes to it are made on the full platform.');
    const edit = world.document.querySelector(`a[href="/pages/${idOf(1)}/edit"]`);
    expect(edit?.textContent).toContain('Edit on the full platform');
    await world.desktop.router.go(`/pages/${idOf(1)}/edit`);
    expect(world.document.querySelector('h1')?.textContent?.trim()).toBe('Needs A Connection');
    expect(world.document.querySelector('form[data-offline-command]')).toBeNull();
  });
});
