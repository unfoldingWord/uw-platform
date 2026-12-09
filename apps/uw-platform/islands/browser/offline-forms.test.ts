import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { memoryStore } from '@uw/sync-client/memory-store';
import type { ReplicaStore } from '@uw/sync-client/store';
import { entry, idOf, page, task } from '@uw/sync-client/testing/rows';
import { QUEUED_TEXT } from './command-form.ts';
import { NOTHING_CHANGED, wireOfflineForms } from './offline-forms.ts';

const now = new Date('2026-12-08T10:00:00.000Z');

function formMarkup(command: string, endpoint: string, fields: string, go = ''): string {
  const goAttr = go === '' ? '' : ` data-go="${go}"`;
  return `<form data-offline-command="${command}" data-endpoint="${endpoint}"${goAttr} method="post" action="#">${fields}<button type="submit">Save</button><p data-outcome role="status"></p></form>`;
}

function rig(markup: string, store: ReplicaStore) {
  const dom = new JSDOM(`<!DOCTYPE html><body>${markup}</body>`, { url: 'https://uw.example/' });
  const posted: unknown[] = [];
  const went: string[] = [];
  let n = 0;
  wireOfflineForms(dom.window.document, {
    store: () => Promise.resolve(store),
    uuid: () => idOf(0x7000 + (n += 1)),
    now: () => now,
    post: (message) => posted.push(message),
    go: (href) => went.push(href),
  });
  return { dom, document: dom.window.document, posted, went };
}

function submit(dom: JSDOM): void {
  const form = dom.window.document.querySelector('form');
  form?.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
}

async function settled(): Promise<void> {
  for (let n = 0; n < 8; n += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

const outcome = (document: Document): string =>
  document.querySelector('[data-outcome]')?.textContent ?? '';

describe('OF a form on an offline screen records into the outbox', () => {
  it('goes busy at once, records with its base, asks the worker to sync and follows data-go', async () => {
    const store = memoryStore();
    await store.putRows('pages', [page(1, { version: 3 })]);
    const fields = `<input type="hidden" name="pageId" value="${idOf(1)}"><input name="title" value="Edited"><textarea name="bodyMd">Body</textarea>`;
    const world = rig(formMarkup('update_page', '/api/pages/commands', fields, '/pages/x'), store);
    submit(world.dom);
    expect(world.document.querySelector('form')?.getAttribute('aria-busy')).toBe('true');
    await settled();
    const [recorded] = await store.listOutbox();
    expect(recorded).toMatchObject({
      command: 'update_page',
      endpoint: '/api/pages/commands',
      state: 'waiting',
      base: { kind: 'page_edit', version: 3, title: 'Page 1', bodyMd: 'Body 1' },
      recordedAt: now.toISOString(),
    });
    expect(outcome(world.document)).toBe(QUEUED_TEXT);
    expect(world.posted).toEqual([{ type: 'sync' }]);
    expect(world.went).toEqual(['/pages/x']);
    expect(world.document.querySelector('form')?.hasAttribute('aria-busy')).toBe(false);
  });

  it('says why in place and records nothing when the form is not a command', async () => {
    const store = memoryStore();
    const fields = `<input type="hidden" name="pageId" value="${idOf(1)}"><textarea name="bodyMd">  </textarea>`;
    const world = rig(formMarkup('comment_page', '/api/pages/commands', fields, '/x'), store);
    submit(world.dom);
    await settled();
    expect(await store.listOutbox()).toEqual([]);
    expect(outcome(world.document)).toBe('Malformed command');
    expect(world.posted).toEqual([]);
    expect(world.went).toEqual([]);
  });

  it('records nothing for an edit of a task that is not on this device', async () => {
    const store = memoryStore();
    const fields = `<input type="hidden" name="rowId" value="${idOf(9)}">`;
    const world = rig(formMarkup('set_property', '/api/collections/commands', fields), store);
    submit(world.dom);
    await settled();
    expect(outcome(world.document)).toBe('Malformed command');
  });
});

describe('OF an offline task edit with nothing changed says so', () => {
  it('records nothing, says nothing changed, and neither syncs nor moves on', async () => {
    const store = memoryStore();
    await store.putRows('tasks', [task(2, { title: 'Task 2', status: 'open', due: null })]);
    const fields = `<input type="hidden" name="rowId" value="${idOf(2)}"><input name="title" value="Task 2"><input name="status" value="open"><input name="due" value="">`;
    const world = rig(formMarkup('set_property', '/api/collections/commands', fields, '/x'), store);
    submit(world.dom);
    await settled();
    expect(await store.listOutbox()).toEqual([]);
    expect(outcome(world.document)).toBe(NOTHING_CHANGED);
    expect(world.posted).toEqual([]);
    expect(world.went).toEqual([]);
  });
});

describe('OF the reconnect review acts on the outbox itself', () => {
  it('saves a chosen version of a page conflict and sends it again', async () => {
    const store = memoryStore();
    const held = entry(1, {
      command: 'update_page',
      body: { command: 'update_page', requestId: idOf(0x1001), expectedVersion: 1 },
      base: { kind: 'page_edit', pageId: idOf(1), version: 1, title: 'A', bodyMd: 'a' },
      state: 'held',
      held: { reason: 'conflict', theirs: { version: 2, title: 'B', bodyMd: 'b' } },
    });
    await store.putOutbox(held);
    const fields = `<input type="hidden" name="entryId" value="${held.id}"><input name="title" value="C"><textarea name="bodyMd">c</textarea>`;
    const world = rig(
      formMarkup('save_version', '/api/pages/commands', fields, '/offline/reconnect'),
      store,
    );
    submit(world.dom);
    await settled();
    const [saved] = await store.listOutbox();
    expect(saved).toMatchObject({
      state: 'waiting',
      body: { expectedVersion: 2, title: 'C', bodyMd: 'c' },
    });
    expect(world.posted).toEqual([{ type: 'sync' }]);
    expect(world.went).toEqual(['/offline/reconnect']);
  });
});

describe('OF the reconnect review discards and retries', () => {
  it('discards and retries a held entry', async () => {
    const store = memoryStore();
    await store.putOutbox(entry(2, { state: 'held', held: { reason: 'not_permitted' } }));
    await store.putOutbox(entry(3, { state: 'held', held: { reason: 'not_permitted' } }));
    const discard = rig(
      formMarkup(
        'discard_entry',
        '/api/pages/commands',
        `<input type="hidden" name="entryId" value="${idOf(0x1002)}">`,
      ),
      store,
    );
    submit(discard.dom);
    await settled();
    const retry = rig(
      formMarkup(
        'retry_entry',
        '/api/pages/commands',
        `<input type="hidden" name="entryId" value="${idOf(0x1003)}">`,
      ),
      store,
    );
    submit(retry.dom);
    await settled();
    const states = new Map((await store.listOutbox()).map((item) => [item.id, item.state]));
    expect(states.get(idOf(0x1002))).toBe('discarded');
    expect(states.get(idOf(0x1003))).toBe('waiting');
    expect(outcome(discard.document)).toBe('Discarded');
  });
});
