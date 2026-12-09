import { describe, expect, it } from 'vitest';
import type { JdArea } from '@uw/contracts';
import { memoryStore } from '@uw/sync-client/memory-store';
import { emptyMeta } from '@uw/sync-client/store';
import { SIGN_IN_PATH } from '@uw/ui/components/sync-status.tsx';
import { idOf, page, replicaId, task } from '@uw/sync-client/testing/rows';
import { queueCommand, queueTarget } from '@uw/offline-ui/command-core';
import { isOfflineOnly, routeOf, SIGN_IN_FLAG, throughNetwork } from './navigate-core.ts';

const origin = 'https://uw.example';
const now = new Date('2026-12-08T10:00:00.000Z');

async function heldStore(held: readonly JdArea[] = ['10-19', '20-29']) {
  const store = memoryStore();
  await store.putMeta({ ...emptyMeta, replicaId, cursor: 'c', held: [...held] });
  return store;
}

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
    const store = await heldStore();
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
    const store = await heldStore();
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

const pagesTarget = { endpoint: '/api/pages/commands', command: 'update_page' } as const;
const NEEDS_CONNECTION = { status: 'needs_connection' };

function pageEdit(pageId: string, expectedVersion: number) {
  return {
    command: 'update_page',
    requestId: idOf(0x110),
    pageId,
    expectedVersion,
    slug: 'secret',
    title: 'Field visit',
    parentId: null,
    frontmatter: {},
    bodyMd: 'Names and places',
    status: 'active',
  };
}

function setOn(collection: string, rowId: string, property: string, value: unknown) {
  return { command: 'set_property', requestId: idOf(0x111), collection, rowId, property, value };
}

async function refusedWith(
  store: Awaited<ReturnType<typeof heldStore>>,
  target: Parameters<typeof queueCommand>[1],
  body: unknown,
) {
  expect(await queueCommand(store, target, JSON.stringify(body), now)).toEqual(NEEDS_CONNECTION);
}

describe('OF a command is recorded only for what this device may hold', () => {
  it('records nothing for a valid update_page of a page absent from the replica, and says a connection is needed', async () => {
    const store = await heldStore();
    await refusedWith(store, pagesTarget, pageEdit(idOf(0x40), 1));
    expect(await store.listOutbox()).toEqual([]);
  });

  it('records nothing for a page edit whose expected version is not the version on this device', async () => {
    const store = await heldStore();
    await store.putRows('pages', [page(1, { version: 4 })]);
    await refusedWith(store, pagesTarget, pageEdit(idOf(1), 3));
    expect(await store.listOutbox()).toEqual([]);
  });

  it('records nothing for a page this device holds outside its held areas', async () => {
    const store = await heldStore(['20-29']);
    await store.putRows('pages', [page(1, { version: 4 })]);
    await refusedWith(store, pagesTarget, pageEdit(idOf(1), 4));
    expect(await store.listOutbox()).toEqual([]);
  });

  it('records nothing for a task field a device does not edit, another collection, or a withheld field', async () => {
    const store = await heldStore();
    await store.putRows('tasks', [task(2), task(3, { description: undefined })]);
    const target = { endpoint: '/api/collections/commands', command: 'set_property' } as const;
    await refusedWith(store, target, setOn('tasks', idOf(2), 'priority', 'high'));
    await refusedWith(store, target, setOn('project', idOf(2), 'title', 'x'));
    await refusedWith(store, target, setOn('tasks', idOf(3), 'description', 'x'));
    await refusedWith(store, target, setOn('tasks', idOf(9), 'title', 'x'));
    expect(await store.listOutbox()).toEqual([]);
  });

  it('records nothing for a comment or checklist tick on a page or task absent from the replica', async () => {
    const store = await heldStore();
    const comment = { endpoint: '/api/pages/commands', command: 'comment_page' } as const;
    const body = { command: 'comment_page', requestId: idOf(0x112), commentId: idOf(0x113) };
    await refusedWith(store, comment, { ...body, pageId: idOf(5), bodyMd: 'Hi', quote: null });
    const tick = { endpoint: '/api/collections/commands', command: 'check_task_item' } as const;
    const ticked = { command: 'check_task_item', requestId: idOf(0x114), taskId: idOf(6) };
    await refusedWith(store, tick, { ...ticked, item: 0, checked: true, revision: 'a'.repeat(64) });
    expect(await store.listOutbox()).toEqual([]);
  });
});

describe('OF a create is recorded only in an area this device may hold', () => {
  const create = { endpoint: '/api/pages/commands', command: 'create_page' } as const;
  const row = { endpoint: '/api/collections/commands', command: 'create_row' } as const;

  function newPage(jdArea: string, change: Record<string, unknown> = {}) {
    return {
      command: 'create_page',
      requestId: idOf(0x120),
      pageId: idOf(0x121),
      type: 'knowledge',
      jdArea,
      slug: 'notes',
      title: 'Notes',
      parentId: null,
      frontmatter: {},
      bodyMd: 'Body',
      status: 'draft',
      ...change,
    };
  }

  function newTask(jdArea: string, values: Record<string, unknown> = {}) {
    const ids = { requestId: idOf(0x122), rowId: idOf(0x123) };
    return { command: 'create_row', ...ids, collection: 'tasks', jdArea, title: 'Call', values };
  }

  it('records a draft page and a task in a held area', async () => {
    const store = await heldStore();
    await store.putRows('tasks', [task(2, { jdArea: '20-29' })]);
    expect(await queueCommand(store, create, JSON.stringify(newPage('10-19')), now)).toMatchObject({
      status: 'queued',
    });
    const created = newTask('20-29', { description: 'Soon' });
    expect(await queueCommand(store, row, JSON.stringify(created), now)).toMatchObject({
      status: 'queued',
    });
    expect(await store.listOutbox()).toHaveLength(2);
  });

  it('records nothing in an area not held, a sensitive area, or with fields a device does not edit', async () => {
    const store = await heldStore(['10-19', '60-69']);
    await refusedWith(store, create, newPage('30-39'));
    await refusedWith(store, create, newPage('60-69'));
    await refusedWith(store, create, newPage('10-19', { type: 'policy' }));
    await refusedWith(store, create, newPage('10-19', { parentId: idOf(0x124) }));
    await refusedWith(store, row, newTask('60-69'));
    await refusedWith(store, row, newTask('10-19', { priority: 'high' }));
    await refusedWith(store, row, { ...newTask('10-19'), collection: 'project' });
    expect(await store.listOutbox()).toEqual([]);
  });
});

describe('OF a new task carries only fields this device is shown in its area', () => {
  const row = { endpoint: '/api/collections/commands', command: 'create_row' } as const;

  function newTask(jdArea: string, values: Record<string, unknown> = {}) {
    const ids = { requestId: idOf(0x125), rowId: idOf(0x126) };
    return { command: 'create_row', ...ids, collection: 'tasks', jdArea, title: 'Call', values };
  }

  it('records nothing for a new task field this device is not shown in that area', async () => {
    const store = await heldStore();
    await store.putRows('tasks', [task(2, { description: undefined, due: undefined })]);
    await refusedWith(store, row, newTask('10-19', { description: 'Names and places' }));
    await refusedWith(store, row, newTask('10-19', { due: '2026-12-20' }));
    await refusedWith(store, row, newTask('20-29', { status: 'open' }));
    expect(await store.listOutbox()).toEqual([]);
    const titled = await queueCommand(
      store,
      row,
      JSON.stringify(newTask('10-19', { status: 'open' })),
      now,
    );
    expect(titled).toMatchObject({ status: 'queued' });
    expect(await queueCommand(store, row, JSON.stringify(newTask('20-29')), now)).toMatchObject({
      status: 'queued',
    });
  });
});
