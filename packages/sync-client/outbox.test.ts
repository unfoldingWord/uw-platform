import { describe, expect, it } from 'vitest';
import type { OutboxEntry } from '@uw/contracts';
import { memoryStore } from './memory-store.ts';
import {
  baseFor,
  discardEntry,
  recordCommand,
  replay,
  resolvePageConflict,
  retryEntry,
} from './outbox.ts';
import type { ReplicaStore } from './store.ts';
import { entry, idOf, page, task } from './testing/rows.ts';
import { accepted, fakeServer, refused, type Route } from './testing/server.ts';

const pageId = idOf(1);
const taskId = idOf(2);
const editId = idOf(0x2001);
const propertyId = idOf(0x2002);
const base = page(1, { version: 3, title: 'Plan', bodyMd: 'One\n\nTwo\n\nThree\n\nFour\n\nFive' });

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

function setStatus(value: string, baseValue: string): OutboxEntry {
  return {
    id: propertyId,
    endpoint: '/api/collections/commands',
    command: 'set_property',
    body: {
      command: 'set_property',
      requestId: propertyId,
      collection: 'tasks',
      rowId: taskId,
      property: 'status',
      value,
    },
    base: { kind: 'task_property', taskId, property: 'status', value: baseValue },
    recordedAt: '2026-12-08T09:01:00.000Z',
    state: 'waiting',
    held: null,
  };
}

async function replayed(
  store: ReplicaStore,
  route: Route,
  refresh: () => Promise<void> = async () => undefined,
) {
  const server = fakeServer(route);
  const report = await replay({ fetch: server.fetch, store, refresh });
  return { report, calls: server.calls };
}

const acceptAll: Route = (_path, body) =>
  accepted(String(new Map(Object.entries(body as object)).get('requestId')));

describe('recording a command', () => {
  it('keeps the body with its request id as the entry id, waiting', async () => {
    const store = memoryStore();
    const recorded = await recordCommand(store, {
      endpoint: '/api/pages/commands',
      command: 'create_page',
      body: { command: 'create_page', requestId: editId },
      base: { kind: 'none' },
      recordedAt: '2026-12-08T09:00:00.000Z',
    });
    expect(recorded).toMatchObject({ id: editId, state: 'waiting', held: null });
    expect(await store.getOutbox(editId)).toEqual(recorded);
  });

  it('refuses a body without a request id', async () => {
    const store = memoryStore();
    await expect(
      recordCommand(store, {
        endpoint: '/api/pages/commands',
        command: 'create_page',
        body: { command: 'create_page' },
        base: { kind: 'none' },
        recordedAt: '2026-12-08T09:00:00.000Z',
      }),
    ).rejects.toThrow();
  });
});

describe('the base of a command', () => {
  it('is the replica page for update_page and the task value for set_property on tasks', async () => {
    const store = memoryStore();
    await store.putRows('pages', [base]);
    await store.putRows('tasks', [task(2, { status: 'review' })]);
    expect(await baseFor(store, 'update_page', { pageId })).toEqual({
      kind: 'page_edit',
      pageId,
      version: 3,
      title: 'Plan',
      bodyMd: base.bodyMd,
    });
    expect(
      await baseFor(store, 'set_property', {
        collection: 'tasks',
        rowId: taskId,
        property: 'status',
      }),
    ).toEqual({ kind: 'task_property', taskId, property: 'status', value: 'review' });
  });

  it('is none for a create, a comment, another collection or a row the replica lacks', async () => {
    const store = memoryStore();
    expect(await baseFor(store, 'create_page', { pageId })).toEqual({ kind: 'none' });
    expect(await baseFor(store, 'comment_task', { taskId })).toEqual({ kind: 'none' });
    expect(await baseFor(store, 'update_page', { pageId })).toEqual({ kind: 'none' });
    expect(
      await baseFor(store, 'set_property', { collection: 'docs', rowId: taskId, property: 'x' }),
    ).toEqual({ kind: 'none' });
  });
});

describe('replaying the outbox', () => {
  it('sends waiting entries in recorded order with their original request ids and bodies', async () => {
    const store = memoryStore();
    await store.putOutbox(entry(2));
    await store.putOutbox(entry(1));
    await store.putOutbox(entry(3, { state: 'held', held: { reason: 'not_permitted' } }));
    const { report, calls } = await replayed(store, acceptAll);
    expect(calls.map((call) => call.path)).toEqual([
      '/api/pages/commands/create_page',
      '/api/pages/commands/create_page',
    ]);
    expect(calls.map((call) => call.body)).toEqual([entry(1).body, entry(2).body]);
    expect(report).toEqual({ sent: 2, held: 0, waiting: 0, stopped: null });
    expect((await store.getOutbox(entry(1).id))?.state).toBe('sent');
  });
});

describe('replaying page edits', () => {
  it('sends a page edit whose base is still the replica version', async () => {
    const store = memoryStore();
    await store.putRows('pages', [base]);
    await store.putOutbox(edit('Plan', 'Mine'));
    const { calls } = await replayed(store, acceptAll);
    expect(calls[0]?.body).toEqual(edit('Plan', 'Mine').body);
  });

  it('rebases a page edit onto the current version when only other fields moved', async () => {
    const store = memoryStore();
    await store.putRows('pages', [{ ...base, version: 5, status: 'draft', frontmatter: { a: 1 } }]);
    await store.putOutbox(edit('Plan', 'Mine'));
    const { calls, report } = await replayed(store, acceptAll);
    expect(calls[0]?.body).toMatchObject({
      expectedVersion: 5,
      title: 'Plan',
      bodyMd: 'Mine',
      status: 'draft',
      frontmatter: { a: 1 },
    });
    expect(report.sent).toBe(1);
  });

  it('sends a page edit when the two sides changed different things', async () => {
    const store = memoryStore();
    await store.putRows('pages', [{ ...base, version: 4, title: 'Their title' }]);
    await store.putOutbox(edit('Plan', 'Mine'));
    const { calls } = await replayed(store, acceptAll);
    expect(calls[0]?.body).toMatchObject({
      expectedVersion: 4,
      title: 'Their title',
      bodyMd: 'Mine',
    });
  });
});

describe('replaying page edits changed on both sides', () => {
  it('holds a page edit whose body changed on both sides, with theirs and a proposal', async () => {
    const store = memoryStore();
    const theirs = base.bodyMd.replace('Five', 'Five, theirs');
    await store.putRows('pages', [{ ...base, version: 4, bodyMd: theirs }]);
    await store.putOutbox(edit('Plan', base.bodyMd.replace('One', 'One, mine')));
    const { calls, report } = await replayed(store, acceptAll);
    expect(calls).toEqual([]);
    expect(report).toEqual({ sent: 0, held: 1, waiting: 0, stopped: null });
    expect((await store.getOutbox(editId))?.held).toEqual({
      reason: 'conflict',
      theirs: { version: 4, title: 'Plan', bodyMd: theirs },
      proposal: theirs.replace('One', 'One, mine'),
    });
  });

  it('holds a clashing page edit without a proposal when the hunks clash', async () => {
    const store = memoryStore();
    await store.putRows('pages', [
      { ...base, version: 4, bodyMd: base.bodyMd.replace('Three', 'X') },
    ]);
    await store.putOutbox(edit('Plan', base.bodyMd.replace('Three', 'Y')));
    await replayed(store, acceptAll);
    const held = (await store.getOutbox(editId))?.held;
    expect(held?.reason).toBe('conflict');
    expect(held?.proposal).toBeUndefined();
  });
});

describe('replaying task properties and refusals', () => {
  it('sends a task property whose replica value still equals its base, with that base as the expected value', async () => {
    const store = memoryStore();
    await store.putRows('tasks', [task(2, { status: 'open' })]);
    await store.putOutbox(setStatus('done', 'open'));
    const { report, calls } = await replayed(store, acceptAll);
    expect(report.sent).toBe(1);
    expect(calls[0]?.body).toEqual({ ...setStatus('done', 'open').body, expectedValue: 'open' });
  });

  it('holds a task property someone else set to another value', async () => {
    const store = memoryStore();
    await store.putRows('tasks', [task(2, { status: 'review' })]);
    await store.putOutbox(setStatus('done', 'open'));
    const { calls } = await replayed(store, acceptAll);
    expect(calls).toEqual([]);
    expect((await store.getOutbox(propertyId))?.held).toEqual({
      reason: 'conflict',
      theirs: { value: 'review' },
    });
  });

  it('sends a task property someone else already set to the same value', async () => {
    const store = memoryStore();
    await store.putRows('tasks', [task(2, { status: 'done' })]);
    await store.putOutbox(setStatus('done', 'open'));
    expect((await replayed(store, acceptAll)).report.sent).toBe(1);
  });

  it('holds a refused command with its reason', async () => {
    const store = memoryStore();
    await store.putOutbox(entry(1));
    const { report } = await replayed(store, () => refused('not_permitted', 403));
    expect(report.held).toBe(1);
    expect((await store.getOutbox(entry(1).id))?.held).toEqual({ reason: 'not_permitted' });
  });
});

describe('replaying a task property the server refuses as changed', () => {
  it('pulls once when the server refuses a task property as changed, then holds it for review', async () => {
    const store = memoryStore();
    await store.putRows('tasks', [task(2, { priority: 'normal' })]);
    await store.putOutbox({
      ...setStatus('low', 'normal'),
      body: { ...setStatus('low', 'normal').body, property: 'priority' },
      base: { kind: 'task_property', taskId, property: 'priority', value: 'normal' },
    });
    const refresh = async () => {
      await store.putRows('tasks', [task(2, { priority: 'high' })]);
    };
    const { calls, report } = await replayed(store, () => refused('stale_version'), refresh);
    expect(calls).toHaveLength(1);
    expect(report).toEqual({ sent: 0, held: 1, waiting: 0, stopped: null });
    expect((await store.getOutbox(propertyId))?.held).toEqual({
      reason: 'conflict',
      theirs: { value: 'high' },
    });
  });
});

describe('replaying against a stale or absent server', () => {
  it('pulls once on stale_version and then takes the conflict path', async () => {
    const store = memoryStore();
    await store.putRows('pages', [base]);
    await store.putOutbox(edit('Plan', 'Mine'));
    const refresh = async () => {
      await store.putRows('pages', [{ ...base, version: 4, bodyMd: 'Theirs' }]);
    };
    const { calls, report } = await replayed(store, () => refused('stale_version'), refresh);
    expect(calls).toHaveLength(1);
    expect(report.held).toBe(1);
    expect((await store.getOutbox(editId))?.held?.theirs).toEqual({
      version: 4,
      title: 'Plan',
      bodyMd: 'Theirs',
    });
  });

  it('resends once after stale_version when the fresh row moved only other fields', async () => {
    const store = memoryStore();
    await store.putRows('pages', [base]);
    await store.putOutbox(edit('Plan', 'Mine'));
    const refresh = async () => {
      await store.putRows('pages', [{ ...base, version: 4, status: 'draft' }]);
    };
    let first = true;
    const route: Route = (_path, body) => {
      if (!first) return acceptAll(_path, body);
      first = false;
      return refused('stale_version');
    };
    const { calls, report } = await replayed(store, route, refresh);
    expect(calls.map((call) => call.body)).toMatchObject([
      { expectedVersion: 3 },
      { expectedVersion: 4 },
    ]);
    expect(report.sent).toBe(1);
  });
});

describe('replaying while offline or signed out', () => {
  it('leaves the entry waiting and stops on a network failure', async () => {
    const store = memoryStore();
    await store.putOutbox(entry(1));
    await store.putOutbox(entry(2));
    const { calls, report } = await replayed(store, () => 'network');
    expect(calls).toHaveLength(1);
    expect(report).toEqual({ sent: 0, held: 0, waiting: 2, stopped: 'offline' });
    expect((await store.getOutbox(entry(1).id))?.state).toBe('waiting');
  });

  it('stops as signed out on a redirect to sign in', async () => {
    const store = memoryStore();
    await store.putOutbox(entry(1));
    const { report } = await replayed(store, () => 'redirect');
    expect(report.stopped).toBe('signed_out');
    expect((await store.getOutbox(entry(1).id))?.state).toBe('waiting');
  });
});

describe('replaying leftovers', () => {
  it('sends an entry a crash left sending', async () => {
    const store = memoryStore();
    await store.putOutbox(entry(1, { state: 'sending' }));
    expect((await replayed(store, acceptAll)).report.sent).toBe(1);
  });

  it('keeps only the last 50 sent entries', async () => {
    const store = memoryStore();
    for (let n = 0; n < 55; n += 1) await store.putOutbox(entry(n, { state: 'sent' }));
    await store.putOutbox(entry(59));
    await replayed(store, acceptAll);
    const sent = (await store.listOutbox()).filter((item) => item.state === 'sent');
    expect(sent).toHaveLength(50);
    expect(sent.map((item) => item.id)).not.toContain(entry(0).id);
    expect(sent.map((item) => item.id)).toContain(entry(59).id);
  });

  it('keeps only the last 50 discarded entries', async () => {
    const store = memoryStore();
    for (let n = 0; n < 55; n += 1) await store.putOutbox(entry(n, { state: 'discarded' }));
    await replayed(store, acceptAll);
    const discarded = (await store.listOutbox()).filter((item) => item.state === 'discarded');
    expect(discarded).toHaveLength(50);
    expect(discarded.map((item) => item.id)).not.toContain(entry(4).id);
    expect(discarded.map((item) => item.id)).toContain(entry(54).id);
  });
});

describe('what the person does with a held entry', () => {
  it('discards it', async () => {
    const store = memoryStore();
    await store.putOutbox(entry(1, { state: 'held', held: { reason: 'not_permitted' } }));
    await discardEntry(store, entry(1).id);
    expect(await store.getOutbox(entry(1).id)).toMatchObject({ state: 'discarded', held: null });
  });

  it('tries it again', async () => {
    const store = memoryStore();
    await store.putOutbox(entry(1, { state: 'held', held: { reason: 'internal_error' } }));
    await retryEntry(store, entry(1).id);
    expect(await store.getOutbox(entry(1).id)).toMatchObject({ state: 'waiting', held: null });
  });

  it('tries a task conflict again against their value, so my value is sent', async () => {
    const store = memoryStore();
    await store.putRows('tasks', [task(2, { status: 'review' })]);
    const held = { reason: 'conflict', theirs: { value: 'review' } };
    await store.putOutbox({ ...setStatus('done', 'open'), state: 'held', held });
    await retryEntry(store, propertyId);
    expect((await store.getOutbox(propertyId))?.base).toEqual({
      kind: 'task_property',
      taskId,
      property: 'status',
      value: 'review',
    });
    const { report, calls } = await replayed(store, acceptAll);
    expect(report.sent).toBe(1);
    expect(calls[0]?.body).toMatchObject({
      property: 'status',
      value: 'done',
      expectedValue: 'review',
    });
  });
});

describe('saving a chosen version of a page conflict', () => {
  it('saves a chosen version of a page conflict against their version', async () => {
    const store = memoryStore();
    await store.putRows('pages', [{ ...base, version: 4, bodyMd: 'Theirs' }]);
    const held = {
      ...edit('Plan', 'Mine'),
      state: 'held' as const,
      held: { reason: 'conflict', theirs: { version: 4, title: 'Plan', bodyMd: 'Theirs' } },
      attempted: false,
    };
    await store.putOutbox(held);
    await resolvePageConflict(store, editId, { title: 'Plan', bodyMd: 'Both' });
    expect(await store.getOutbox(editId)).toMatchObject({
      state: 'waiting',
      held: null,
      body: { expectedVersion: 4, title: 'Plan', bodyMd: 'Both', requestId: editId },
      base: { kind: 'page_edit', pageId, version: 4, title: 'Plan', bodyMd: 'Theirs' },
    });
  });

  it('keeps the slug, parent, frontmatter and status the page has now, and changes only title and body', async () => {
    const store = memoryStore();
    const parentId = idOf(0x50);
    const metadata = { slug: 'renamed', parentId, frontmatter: { owner: 'them' } };
    await store.putRows('pages', [
      { ...base, ...metadata, version: 4, status: 'draft', bodyMd: 'Theirs' },
    ]);
    await store.putOutbox({
      ...edit('Plan', 'Mine'),
      state: 'held',
      held: { reason: 'conflict', theirs: { version: 4, title: 'Plan', bodyMd: 'Theirs' } },
      attempted: false,
    });
    await resolvePageConflict(store, editId, { title: 'Plan', bodyMd: 'Both' });
    const { calls, report } = await replayed(store, acceptAll);
    expect(report.sent).toBe(1);
    expect(calls[0]?.body).toEqual({
      ...edit('Plan', 'Mine').body,
      ...metadata,
      expectedVersion: 4,
      status: 'draft',
      title: 'Plan',
      bodyMd: 'Both',
    });
  });
});

describe('saving a chosen version of a page that left this device', () => {
  it('keeps the conflict held when the page is no longer on this device', async () => {
    const store = memoryStore();
    await store.putOutbox({
      ...edit('Plan', 'Mine'),
      state: 'held',
      held: { reason: 'conflict', theirs: { version: 4, title: 'Plan', bodyMd: 'Theirs' } },
    });
    await resolvePageConflict(store, editId, { title: 'Plan', bodyMd: 'Both' });
    expect((await store.getOutbox(editId))?.state).toBe('held');
  });
});

describe('the base of a command from the form the person saw', () => {
  it('takes a set_property base from its expected value, not the replica', async () => {
    const store = memoryStore();
    await store.putRows('tasks', [task(2, { status: 'review' })]);
    const body = { collection: 'tasks', rowId: taskId, property: 'status', expectedValue: 'open' };
    expect(await baseFor(store, 'set_property', body)).toEqual({
      kind: 'task_property',
      taskId,
      property: 'status',
      value: 'open',
    });
  });
});
