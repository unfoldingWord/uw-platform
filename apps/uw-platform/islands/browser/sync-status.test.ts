import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { SYNC_EVERY_MS, wireSyncStatus } from './sync-status.ts';

const region = (tone: string): string =>
  `<p data-sync-status role="status" aria-live="polite" hidden class="${tone}"><span data-sync-line></span><span data-sync-action></span><template data-sync-needs><a href="/offline/reconnect" class="kindle">Review them</a></template><template data-sync-sign-in><a href="/?uw-sign-in=1">Sign in again</a></template><template data-sync-sign-out><a href="/cdn-cgi/access/logout">Sign out and sign in again</a></template></p>`;

function rig(visible = true) {
  const dom = new JSDOM(`<!DOCTYPE html><body>${region('bar')}${region('phone')}</body>`);
  const posted: unknown[] = [];
  const handlers: ((data: unknown) => void)[] = [];
  const online: (() => void)[] = [];
  const timers: { ms: number; run: () => void }[] = [];
  let persisted = 0;
  wireSyncStatus(dom.window.document, {
    post: (message) => posted.push(message),
    listen: (handle) => handlers.push(handle),
    online: (run) => online.push(run),
    every: (ms, run) => timers.push({ ms, run }),
    visible: () => visible,
    persist: () => (persisted += 1),
  });
  const send = (data: unknown): void => handlers.forEach((handle) => handle(data));
  return {
    document: dom.window.document,
    posted,
    send,
    online,
    timers,
    persisted: () => persisted,
  };
}

const regions = (document: Document) => [...document.querySelectorAll('[data-sync-status]')];

describe('OF the sync status line', () => {
  it('asks the worker for its status on load and stays hidden until one arrives', () => {
    const world = rig();
    expect(world.posted).toEqual([{ type: 'status' }]);
    expect(regions(world.document).every((p) => p.hasAttribute('hidden'))).toBe(true);
  });

  it('shows one line in every region once a status arrives, and asks to keep storage once', () => {
    const world = rig();
    world.send({ type: 'sync-status', status: { kind: 'offline', waiting: 2 } });
    world.send({ type: 'sync-status', status: { kind: 'syncing' } });
    for (const shown of regions(world.document)) {
      expect(shown.hasAttribute('hidden')).toBe(false);
      expect(shown.querySelector('[data-sync-line]')?.textContent).toBe('Syncing');
    }
    expect(world.persisted()).toBe(1);
  });

  it('links the reconnect review when changes need you, and sign in when the session ended', () => {
    const world = rig();
    world.send({ type: 'sync-status', status: { kind: 'needs_you', held: 3 } });
    const [bar] = regions(world.document);
    expect(bar?.querySelector('[data-sync-line]')?.textContent).toBe('3 changes need you');
    expect(bar?.querySelector('[data-sync-action] a')?.getAttribute('href')).toBe(
      '/offline/reconnect',
    );
    world.send({ type: 'sync-status', status: { kind: 'sign_in' } });
    expect(bar?.querySelectorAll('[data-sync-action] a')).toHaveLength(1);
    expect(bar?.querySelector('[data-sync-action] a')?.getAttribute('href')).toBe('/?uw-sign-in=1');
  });

  it('says one change needs you in the singular', () => {
    const world = rig();
    world.send({ type: 'sync-status', status: { kind: 'needs_you', held: 1 } });
    const [bar] = regions(world.document);
    expect(bar?.querySelector('[data-sync-line]')?.textContent).toBe('1 change needs you');
  });

  it('ignores a message that is not a status', () => {
    const world = rig();
    world.send({ type: 'sync-status', status: { kind: 'unknown' } });
    world.send('noise');
    expect(regions(world.document).every((p) => p.hasAttribute('hidden'))).toBe(true);
    expect(world.persisted()).toBe(0);
  });
});

describe('OF a revoked copy waits for the person to sign in again', () => {
  it('says the copy was removed and links to signing out, without asking the worker for a new copy', () => {
    const world = rig();
    world.send({ type: 'sync-status', status: { kind: 'revoked' } });
    const [bar] = regions(world.document);
    expect(bar?.querySelector('[data-sync-line]')?.textContent).toBe(
      'This copy was removed from this device. Sign out and sign in again to start a new copy.',
    );
    const out = bar?.querySelector<HTMLAnchorElement>('[data-sync-action] a');
    expect(out?.textContent).toBe('Sign out and sign in again');
    expect(out?.getAttribute('href')).toBe('/cdn-cgi/access/logout');
    expect(world.posted).toEqual([{ type: 'status' }]);
  });
});

describe('OF a copy whose owner is unknown waits for a connection', () => {
  it('says the copy is hidden until a sync shows whose it is', () => {
    const world = rig();
    world.send({ type: 'sync-status', status: { kind: 'check_owner' } });
    const [bar] = regions(world.document);
    expect(bar?.querySelector('[data-sync-line]')?.textContent).toBe(
      'Someone signed in again. This copy is hidden until it syncs.',
    );
  });

  it('says sync is not available when it is refused, and asks for an update on another protocol', () => {
    const world = rig();
    const [bar] = regions(world.document);
    world.send({ type: 'sync-status', status: { kind: 'refused', reason: 'not_wired' } });
    expect(bar?.querySelector('[data-sync-line]')?.textContent).toBe(
      'Sync is not available: offline copies are not turned on for this platform.',
    );
    world.send({ type: 'sync-status', status: { kind: 'update_needed' } });
    expect(bar?.querySelector('[data-sync-line]')?.textContent).toBe(
      'This app needs an update to keep syncing.',
    );
  });
});

describe('OF the page asks the worker to sync', () => {
  it('when the browser comes back online and every five minutes while visible', () => {
    const world = rig();
    world.online.forEach((run) => run());
    expect(world.timers.map((timer) => timer.ms)).toEqual([SYNC_EVERY_MS]);
    expect(SYNC_EVERY_MS).toBe(300_000);
    world.timers.forEach((timer) => timer.run());
    expect(world.posted).toEqual([{ type: 'status' }, { type: 'sync' }, { type: 'sync' }]);
    const hidden = rig(false);
    hidden.timers.forEach((timer) => timer.run());
    expect(hidden.posted).toEqual([{ type: 'status' }]);
  });
});
