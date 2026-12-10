import { describe, expect, it } from 'vitest';
import type { OutboxEntry } from '@uw/contracts';
import { memoryStore } from './memory-store.ts';
import { discardEntry, recordCommand, replay, resolvePageConflict } from './outbox.ts';
import type { ReplicaStore } from './store.ts';
import { idOf, page } from './testing/rows.ts';
import { accepted, fakeServer, refused, type Route } from './testing/server.ts';

const pageId = idOf(1);
const editId = idOf(0x2001);
const base = page(1, { version: 3, title: 'Plan', bodyMd: 'Mine before' });

function edit(title: string, bodyMd: string): OutboxEntry {
  return {
    id: editId,
    endpoint: '/api/pages/commands',
    command: 'update_page',
    body: {
      command: 'update_page',
      requestId: editId,
      pageId,
      expectedVersion: 3,
      slug: base.slug,
      title,
      parentId: null,
      frontmatter: {},
      bodyMd,
      status: 'active',
    },
    base: { kind: 'page_edit', pageId, version: 3, title: 'Plan', bodyMd: base.bodyMd },
    recordedAt: '2026-12-08T09:00:00.000Z',
    state: 'waiting',
    held: null,
  };
}

const acceptAll: Route = (_path, body) =>
  accepted(String(new Map(Object.entries(body as object)).get('requestId')));

async function replayed(store: ReplicaStore, route: Route) {
  const server = fakeServer(route);
  const report = await replay({ fetch: server.fetch, store, refresh: async () => undefined });
  return { report, calls: server.calls };
}

describe('a command that may already have reached the server', () => {
  it('is recorded as tried before it is sent, so a lost answer leaves it marked', async () => {
    const store = memoryStore();
    const { endpoint, command, body, base: seen, recordedAt } = edit('Plan', 'Mine');
    await recordCommand(store, { endpoint, command, body, base: seen, recordedAt });
    expect((await store.getOutbox(editId))?.attempted).toBe(false);
    let stored: unknown = null;
    const server = fakeServer(() => 'network');
    const peek = async (input: RequestInfo | URL, init?: RequestInit) => {
      stored = await store.getOutbox(editId);
      return server.fetch(input, init);
    };
    await replay({ fetch: peek as typeof fetch, store, refresh: async () => undefined });
    expect(stored).toMatchObject({ state: 'sending', attempted: true });
    expect(await store.getOutbox(editId)).toMatchObject({ state: 'waiting', attempted: true });
  });

  it('is never marked tried when a conflict holds it before any send', async () => {
    const store = memoryStore();
    await store.putRows('pages', [{ ...base, version: 4, bodyMd: 'Theirs' }]);
    await store.putOutbox({ ...edit('Plan', 'Mine'), attempted: false });
    const { calls } = await replayed(store, acceptAll);
    expect(calls).toEqual([]);
    expect(await store.getOutbox(editId)).toMatchObject({ state: 'held', attempted: false });
  });
});

describe('saving a chosen version of a command that may already have reached the server', () => {
  it('keeps its body and request id when a chosen version is saved, and queues that anew', async () => {
    const store = memoryStore();
    await store.putRows('pages', [{ ...base, version: 4, bodyMd: 'Theirs' }]);
    const sent = {
      ...edit('Plan', 'Mine'),
      state: 'held' as const,
      held: { reason: 'conflict', theirs: { version: 4, title: 'Plan', bodyMd: 'Theirs' } },
      attempted: true,
    };
    await store.putOutbox(sent);
    const saved = await resolvePageConflict(store, editId, { title: 'Plan', bodyMd: 'Both' });
    expect(await store.getOutbox(editId)).toEqual({ ...sent, state: 'discarded', held: null });
    expect(saved?.id).not.toBe(editId);
    expect(saved).toMatchObject({
      state: 'waiting',
      attempted: false,
      body: { requestId: saved?.id, expectedVersion: 4, bodyMd: 'Both' },
    });
    const { calls, report } = await replayed(store, acceptAll);
    expect(report.sent).toBe(1);
    expect(calls[0]?.body).toMatchObject({ requestId: saved?.id, bodyMd: 'Both' });
  });

  it('counts as tried when it was stored before attempts were recorded', async () => {
    const store = memoryStore();
    await store.putRows('pages', [{ ...base, version: 4, bodyMd: 'Theirs' }]);
    await store.putOutbox({
      ...edit('Plan', 'Mine'),
      state: 'held',
      held: { reason: 'conflict', theirs: { version: 4, title: 'Plan', bodyMd: 'Theirs' } },
    });
    const saved = await resolvePageConflict(store, editId, { title: 'Plan', bodyMd: 'Both' });
    expect(saved?.id).not.toBe(editId);
    expect((await store.getOutbox(editId))?.body).toMatchObject({ bodyMd: 'Mine' });
  });
});

const laterId = idOf(0x2002);

function later(bodyMd: string): OutboxEntry {
  const first = edit('Plan', 'Mine');
  return {
    ...first,
    id: laterId,
    body: { ...first.body, requestId: laterId, expectedVersion: 4, bodyMd },
    base: { kind: 'page_edit', pageId, version: 4, title: 'Plan', bodyMd: 'Mine' },
    recordedAt: '2026-12-08T09:00:01.000Z',
    attempted: false,
    after: editId,
  };
}

describe('an edit queued on top of an earlier edit of the same page', () => {
  it('is sent against the earlier edit’s base when that edit was discarded', async () => {
    const store = memoryStore();
    await store.putRows('pages', [base]);
    await store.putOutbox({ ...edit('Plan', 'Mine'), state: 'discarded', attempted: true });
    await store.putOutbox(later('Later'));
    const { calls } = await replayed(store, acceptAll);
    expect(calls[0]?.body).toMatchObject({ requestId: laterId, expectedVersion: 3 });
  });

  it('is sent as recorded once the earlier edit was sent', async () => {
    const store = memoryStore();
    await store.putRows('pages', [base]);
    await store.putOutbox({ ...edit('Plan', 'Mine'), attempted: true });
    await store.putOutbox(later('Later'));
    const { calls } = await replayed(store, acceptAll);
    expect(calls.map((call) => call.body)).toMatchObject([
      { requestId: editId, expectedVersion: 3 },
      { requestId: laterId, expectedVersion: 4 },
    ]);
  });

  it('is based on the server’s version once its conflict is resolved', async () => {
    const store = memoryStore();
    const theirs = { version: 4, title: 'Plan', bodyMd: 'Theirs' };
    await store.putRows('pages', [{ ...base, ...theirs }]);
    const held = { state: 'held' as const, held: { reason: 'conflict', theirs } };
    await store.putOutbox({ ...edit('Plan', 'Mine'), ...held, attempted: true });
    await store.putOutbox({ ...later('Later'), ...held });
    const saved = await resolvePageConflict(store, laterId, { title: 'Plan', bodyMd: 'Both' });
    expect(saved?.after).toBeUndefined();
    const { calls } = await replayed(store, acceptAll);
    expect(calls[0]?.body).toMatchObject({
      requestId: laterId,
      expectedVersion: 4,
      bodyMd: 'Both',
    });
  });
});

describe('an edit queued on top of an earlier edit the server refused', () => {
  const refusing =
    (reason: string): Route =>
    (_path, body) => {
      const requestId = String(new Map(Object.entries(body as object)).get('requestId'));
      return requestId === editId ? refused(reason, 422) : accepted(requestId);
    };

  async function refusedFirst(reason: string) {
    const store = memoryStore();
    await store.putRows('pages', [base]);
    await store.putOutbox({ ...edit('Plan', 'Mine'), attempted: true });
    await store.putOutbox(later('Mine and later'));
    const first = await replayed(store, refusing(reason));
    const again = await replayed(store, acceptAll);
    const state = (await store.getOutbox(laterId))?.state;
    return { report: first.report, sent: [...first.calls, ...again.calls], state };
  }

  it('waits unsent while the earlier edit is held for a refusal other than a conflict', async () => {
    for (const reason of ['invalid_frontmatter', 'not_permitted']) {
      const { report, sent, state } = await refusedFirst(reason);
      expect(sent.map((call) => call.body)).toMatchObject([{ requestId: editId }]);
      expect(state).toBe('waiting');
      expect(report).toMatchObject({ sent: 0, held: 1, waiting: 1 });
    }
  });

  it('is sent against the earlier edit’s base once that edit is discarded', async () => {
    const store = memoryStore();
    await store.putRows('pages', [base]);
    const held = { state: 'held' as const, held: { reason: 'invalid_frontmatter' } };
    await store.putOutbox({ ...edit('Plan', 'Mine'), ...held, attempted: true });
    await store.putOutbox(later('Mine and later'));
    await discardEntry(store, editId);
    const { calls } = await replayed(store, acceptAll);
    expect(calls[0]?.body).toMatchObject({ requestId: laterId, expectedVersion: 3 });
  });
});
