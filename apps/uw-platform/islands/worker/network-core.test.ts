import { describe, expect, it } from 'vitest';
import { memoryStore } from '@uw/sync-client/memory-store';
import { SIGN_IN_PATH } from '@uw/ui/components/sync-status.tsx';
import { idOf, page, task } from '@uw/sync-client/testing/rows';
import { queueCommand, queueTarget } from './command-core.ts';
import { isOfflineOnly, routeOf, SIGN_IN_FLAG, throughNetwork } from './navigate-core.ts';

const origin = 'https://uw.example';
const now = new Date('2026-12-08T10:00:00.000Z');

function opaqueRedirect(): Response {
  const response = new Response(null);
  Object.defineProperty(response, 'type', { value: 'opaqueredirect' });
  return response;
}

function followed(url: string): Response {
  const response = new Response('ok');
  Object.defineProperty(response, 'redirected', { value: true });
  Object.defineProperty(response, 'url', { value: url });
  return response;
}

describe('OF a navigation tries the network first', () => {
  it('passes a page the network answered straight through', async () => {
    const page = new Response('<p>online</p>');
    const fetched = await throughNetwork(
      origin,
      () => Promise.resolve(page),
      () => Promise.reject(new Error('unused')),
    );
    expect(fetched).toEqual({ kind: 'page', response: page });
  });

  it('answers offline when the network fails', async () => {
    const fetched = await throughNetwork(
      origin,
      () => Promise.reject(new TypeError('offline')),
      () => Promise.reject(new Error('unused')),
    );
    expect(fetched).toEqual({ kind: 'offline' });
  });

  it('answers signed out, keeping the redirect, when it leads away to Access, and follows a redirect inside the app', async () => {
    const away = opaqueRedirect();
    const toAccess = await throughNetwork(
      origin,
      () => Promise.resolve(away),
      () => Promise.reject(new TypeError('cors')),
    );
    expect(toAccess).toEqual({ kind: 'signed_out', response: away });
    const inside = await throughNetwork(
      origin,
      () => Promise.resolve(opaqueRedirect()),
      () => Promise.resolve(followed(`${origin}/wiki`)),
    );
    expect(inside.kind).toBe('page');
    expect(inside.kind === 'page' ? inside.response.headers.get('location') : null).toBe(
      `${origin}/wiki`,
    );
    const crossed = await throughNetwork(
      origin,
      () => Promise.resolve(opaqueRedirect()),
      () => Promise.resolve(followed('https://team.cloudflareaccess.com/login')),
    );
    expect(crossed.kind).toBe('signed_out');
  });
});

describe('OF the service worker routes only what it must', () => {
  it('routes commands, navigations and the offline screens, and nothing else', () => {
    const at = (path: string) => new URL(`${origin}${path}`);
    expect(routeOf('POST', 'cors', at('/api/pages/commands/update_page'), origin)).toEqual({
      kind: 'command',
      target: { endpoint: '/api/pages/commands', command: 'update_page' },
    });
    expect(routeOf('POST', 'cors', at('/api/pages/commands/move_page'), origin)).toBeNull();
    expect(routeOf('GET', 'navigate', at('/wiki'), origin)).toEqual({ kind: 'navigate' });
    expect(routeOf('GET', 'navigate', at('/offline/reconnect'), origin)).toEqual({
      kind: 'screen',
    });
    expect(routeOf('GET', 'navigate', at(`/?${SIGN_IN_FLAG}=1`), origin)).toBeNull();
    expect(routeOf('GET', 'navigate', at(SIGN_IN_PATH), origin)).toBeNull();
    expect(routeOf('GET', 'cors', at('/wiki'), origin)).toBeNull();
    expect(routeOf('GET', 'navigate', new URL('https://other.example/wiki'), origin)).toBeNull();
    expect(routeOf('POST', 'navigate', at('/pages/x/edit'), origin)).toBeNull();
  });

  it('keeps only the offline prefix for the service worker alone', () => {
    expect(isOfflineOnly('/offline/reconnect')).toBe(true);
    expect(isOfflineOnly('/offline/new-page')).toBe(true);
    expect(isOfflineOnly('/offline')).toBe(true);
    expect(isOfflineOnly('/offlineish')).toBe(false);
    expect(isOfflineOnly('/wiki')).toBe(false);
  });
});

describe('OF a command sent offline is recorded and answered queued', () => {
  it('intercepts only the page and collection commands an offline screen can record', () => {
    expect(queueTarget('/api/pages/commands/update_page')).toEqual({
      endpoint: '/api/pages/commands',
      command: 'update_page',
    });
    expect(queueTarget('/api/collections/commands/check_task_item')?.command).toBe(
      'check_task_item',
    );
    for (const path of [
      '/api/pages/commands/move_page',
      '/api/collections/commands/save_view',
      '/api/harness/h/commands/approve',
      '/api/pages/commands/update_page/extra',
    ]) {
      expect(queueTarget(path), path).toBeNull();
    }
  });
});

describe('OF a command sent offline is recorded with its base', () => {
  it('records an update_page with the replica page as its base and answers queued with the original request id', async () => {
    const store = memoryStore();
    const row = page(1, { version: 4 });
    await store.putRows('pages', [row]);
    const requestId = idOf(0x100);
    const body = {
      command: 'update_page',
      requestId,
      pageId: row.id,
      expectedVersion: 4,
      slug: row.slug,
      title: 'Renamed',
      parentId: null,
      frontmatter: {},
      bodyMd: 'New body',
      status: 'active',
    };
    const target = { endpoint: '/api/pages/commands', command: 'update_page' } as const;
    expect(await queueCommand(store, target, JSON.stringify(body), now)).toEqual({
      status: 'queued',
      requestId,
    });
    const [recorded] = await store.listOutbox();
    expect(recorded?.id).toBe(requestId);
    expect(recorded?.body).toEqual(body);
    expect(recorded?.state).toBe('waiting');
    expect(recorded?.recordedAt).toBe(now.toISOString());
    expect(recorded?.base).toEqual({
      kind: 'page_edit',
      pageId: row.id,
      version: 4,
      title: row.title,
      bodyMd: row.bodyMd,
    });
  });
});

describe('OF a command sent offline is checked before it is recorded', () => {
  it('records a set_property on tasks with the current value as its base', async () => {
    const store = memoryStore();
    const row = task(2, { status: 'open' });
    await store.putRows('tasks', [row]);
    const body = {
      command: 'set_property',
      requestId: idOf(0x101),
      collection: 'tasks',
      rowId: row.id,
      property: 'status',
      value: 'done',
    };
    const target = { endpoint: '/api/collections/commands', command: 'set_property' } as const;
    await queueCommand(store, target, JSON.stringify(body), now);
    const [recorded] = await store.listOutbox();
    expect(recorded?.base).toEqual({
      kind: 'task_property',
      taskId: row.id,
      property: 'status',
      value: 'open',
    });
  });

  it('refuses to record a body that is not the command it names', async () => {
    const store = memoryStore();
    const target = { endpoint: '/api/pages/commands', command: 'comment_page' } as const;
    expect(await queueCommand(store, target, 'not json', now)).toBeNull();
    expect(
      await queueCommand(store, target, JSON.stringify({ command: 'comment_page' }), now),
    ).toBeNull();
    const other = { command: 'update_page', requestId: idOf(3) };
    expect(await queueCommand(store, target, JSON.stringify(other), now)).toBeNull();
    expect(await store.listOutbox()).toEqual([]);
  });
});
