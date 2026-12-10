import { describe, expect, it } from 'vitest';
import type { OutboxEntry, SyncPage } from '@uw/contracts';
import { memoryStore } from './memory-store.ts';
import { discardEntry, recordCommand, replay, type Recording } from './outbox.ts';
import { pageNow } from './page-text.ts';
import type { ReplicaStore } from './store.ts';
import { idOf, page } from './testing/rows.ts';
import { pagesPlatform, type PagesPlatform } from './testing/pages-platform.ts';
import { fakeServer } from './testing/server.ts';

const row = page(1, { title: 'Plan', bodyMd: 'Server text' });

function editOf(n: number, bodyMd: string, version = 1, recordedAt = '2026-12-08T09:00:00.000Z') {
  const requestId = idOf(0x3000 + n);
  const recording: Recording = {
    endpoint: '/api/pages/commands',
    command: 'update_page',
    body: {
      command: 'update_page',
      requestId,
      pageId: row.id,
      expectedVersion: version,
      slug: row.slug,
      title: 'Plan',
      parentId: null,
      frontmatter: {},
      bodyMd,
      status: 'active',
    },
    base: { kind: 'page_edit', pageId: row.id, version, title: 'Plan', bodyMd: 'Server text' },
    recordedAt,
  };
  return recording;
}

function seenAs(recording: Recording, bodyMd: string): Recording {
  return { ...recording, base: { ...recording.base, bodyMd } as Recording['base'] };
}

async function storeWith(...rows: SyncPage[]): Promise<ReplicaStore> {
  const store = memoryStore();
  await store.putRows('pages', rows);
  return store;
}

async function sync(store: ReplicaStore, platform: PagesPlatform) {
  const server = fakeServer(platform.route);
  const report = await replay({ fetch: server.fetch, store, refresh: async () => undefined });
  return { report, calls: server.calls };
}

function bodyOf(entry: OutboxEntry | undefined): unknown {
  return new Map(Object.entries(entry?.body ?? {})).get('bodyMd');
}

describe('a second edit of a page whose first edit was never sent', () => {
  it('replaces the waiting text, keeping its request id, its expected version and its base', async () => {
    const store = await storeWith(row);
    await recordCommand(store, editOf(1, 'First'));
    await recordCommand(store, seenAs(editOf(2, 'Second', 1, '2026-12-08T09:05:00.000Z'), 'First'));
    const outbox = await store.listOutbox();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({
      id: idOf(0x3001),
      state: 'waiting',
      attempted: false,
      recordedAt: '2026-12-08T09:00:00.000Z',
      body: { requestId: idOf(0x3001), expectedVersion: 1, bodyMd: 'Second' },
      base: { kind: 'page_edit', version: 1, bodyMd: 'Server text' },
    });
  });

  it('sends the second text once on reconnect, with no conflict', async () => {
    const store = await storeWith(row);
    const platform = pagesPlatform(row);
    await recordCommand(store, editOf(1, 'First'));
    await recordCommand(store, seenAs(editOf(2, 'Second'), 'First'));
    const { report, calls } = await sync(store, platform);
    expect(report).toMatchObject({ sent: 1, held: 0, stopped: null });
    expect(calls).toHaveLength(1);
    expect(platform.pages.get(row.id)).toMatchObject({ version: 2, bodyMd: 'Second' });
  });
});

describe('a second edit of a page whose first edit may have reached the server', () => {
  it('never rewrites the tried entry, and queues the second after it on the first text', async () => {
    const store = await storeWith(row);
    const platform = pagesPlatform(row);
    await recordCommand(store, editOf(1, 'First'));
    platform.down = true;
    await sync(store, platform);
    await recordCommand(store, seenAs(editOf(2, 'Second', 1, '2026-12-08T08:00:00.000Z'), 'First'));
    const [first, second] = await store.listOutbox();
    expect(bodyOf(first)).toBe('First');
    expect(first).toMatchObject({ attempted: true, state: 'waiting' });
    expect(second).toMatchObject({
      id: idOf(0x3002),
      after: idOf(0x3001),
      recordedAt: '2026-12-08T09:00:00.001Z',
      body: { expectedVersion: 2, bodyMd: 'Second' },
      base: { kind: 'page_edit', version: 2, title: 'Plan', bodyMd: 'First' },
    });
  });

  it('applies both on one reconnect without a conflict with the first', async () => {
    const store = await storeWith(row);
    const platform = pagesPlatform(row);
    await recordCommand(store, editOf(1, 'First'));
    platform.down = true;
    await sync(store, platform);
    await recordCommand(store, seenAs(editOf(2, 'Second'), 'First'));
    platform.down = false;
    const { report } = await sync(store, platform);
    expect(report).toMatchObject({ sent: 2, held: 0, stopped: null });
    expect(platform.pages.get(row.id)).toMatchObject({ version: 3, bodyMd: 'Second' });
  });

  it('replaces a queued follow-up that was never tried, keeping its place after the first', async () => {
    const store = await storeWith(row);
    const platform = pagesPlatform(row);
    await recordCommand(store, editOf(1, 'First'));
    platform.down = true;
    await sync(store, platform);
    await recordCommand(store, seenAs(editOf(2, 'Second'), 'First'));
    await recordCommand(store, seenAs(editOf(3, 'Third'), 'Second'));
    const outbox = await store.listOutbox();
    expect(outbox).toHaveLength(2);
    expect(outbox[1]).toMatchObject({ id: idOf(0x3002), after: idOf(0x3001) });
    expect(bodyOf(outbox[1])).toBe('Third');
  });
});

describe('an edit that is not folded into an earlier one', () => {
  it('is queued on its own when the earlier edit is held for review', async () => {
    const store = await storeWith(row);
    await recordCommand(store, editOf(1, 'First'));
    const held = (await store.getOutbox(idOf(0x3001)))!;
    await store.putOutbox({ ...held, state: 'held', held: { reason: 'stale_version' } });
    await recordCommand(store, editOf(2, 'Second'));
    const outbox = await store.listOutbox();
    expect(outbox.map(bodyOf)).toEqual(['First', 'Second']);
    expect(outbox[1]?.after).toBeUndefined();
  });

  it('is queued on its own when it was made on a newer version than the waiting edit', async () => {
    const store = await storeWith(page(1, { version: 3 }));
    await recordCommand(store, editOf(1, 'First'));
    await recordCommand(store, editOf(2, 'Second', 3));
    expect((await store.listOutbox()).map(bodyOf)).toEqual(['First', 'Second']);
  });

  it('is queued on its own when it edits another page', async () => {
    const store = await storeWith(row, page(2));
    await recordCommand(store, editOf(1, 'First'));
    const other = editOf(2, 'Other');
    await recordCommand(store, {
      ...other,
      body: { ...other.body, pageId: idOf(2) },
      base: { kind: 'page_edit', pageId: idOf(2), version: 1, title: 'Page 2', bodyMd: 'Body 2' },
    });
    expect(await store.listOutbox()).toHaveLength(2);
  });
});

describe('the text a page shows on this computer', () => {
  it('is the replica row when nothing waits', async () => {
    const store = await storeWith(row);
    expect(await pageNow(store, row)).toEqual({
      title: 'Plan',
      bodyMd: 'Server text',
      base: { version: 1, title: 'Plan', bodyMd: 'Server text' },
      waiting: false,
      held: false,
    });
  });

  it('is the newest unsent text, on the replica row version and the text the person edits from', async () => {
    const store = await storeWith(row);
    const platform = pagesPlatform(row);
    platform.down = true;
    await recordCommand(store, editOf(1, 'First'));
    await sync(store, platform);
    await recordCommand(store, seenAs(editOf(2, 'Second'), 'First'));
    expect(await pageNow(store, row)).toEqual({
      title: 'Plan',
      bodyMd: 'Second',
      base: { version: 1, title: 'Plan', bodyMd: 'Second' },
      waiting: true,
      held: false,
    });
  });

  it('is the sent text on the next version while the replica has not pulled it yet', async () => {
    const store = await storeWith(row);
    await recordCommand(store, editOf(1, 'First'));
    await sync(store, pagesPlatform(row));
    expect(await pageNow(store, row)).toEqual({
      title: 'Plan',
      bodyMd: 'First',
      base: { version: 2, title: 'Plan', bodyMd: 'First' },
      waiting: false,
      held: false,
    });
  });

  it('is the replica row once it has pulled the sent edit, or after a discard', async () => {
    const store = await storeWith(row);
    await recordCommand(store, editOf(1, 'First'));
    await sync(store, pagesPlatform(row));
    const pulled = page(1, { version: 2, title: 'Plan', bodyMd: 'First, then theirs' });
    expect((await pageNow(store, pulled)).bodyMd).toBe('First, then theirs');
    await recordCommand(store, editOf(2, 'Second', 2));
    const second = (await store.getOutbox(idOf(0x3002)))!;
    await store.putOutbox({ ...second, state: 'discarded' });
    expect((await pageNow(store, pulled)).bodyMd).toBe('First, then theirs');
  });
});

describe('a waiting text replaced while a sync is reading the outbox', () => {
  it('is the text the sync sends', async () => {
    const inner = await storeWith(row);
    const platform = pagesPlatform(row);
    await recordCommand(inner, editOf(1, 'First'));
    let replaced = false;
    const store: ReplicaStore = Object.assign(Object.create(inner) as ReplicaStore, {
      listOutbox: async () => {
        const listed = await inner.listOutbox();
        if (!replaced) {
          replaced = true;
          await recordCommand(inner, seenAs(editOf(2, 'Second'), 'First'));
        }
        return listed;
      },
    });
    expect(await sync(store, platform)).toMatchObject({ report: { sent: 1, held: 0 } });
    expect(platform.pages.get(row.id)).toMatchObject({ version: 2, bodyMd: 'Second' });
  });
});

describe('a second edit made from an older view of the page than the waiting edit', () => {
  const stale = () => editOf(2, 'Server text plus folder edit');

  it('never replaces a waiting edit it was not made from, and is held for review on reconnect', async () => {
    const store = await storeWith(row);
    const platform = pagesPlatform(row);
    await recordCommand(store, editOf(1, 'First'));
    await recordCommand(store, stale());
    const outbox = await store.listOutbox();
    expect(outbox.map(bodyOf)).toEqual(['First', 'Server text plus folder edit']);
    expect(outbox[1]?.after).toBeUndefined();
    expect((await sync(store, platform)).report).toMatchObject({ sent: 1, held: 1 });
    expect(platform.pages.get(row.id)).toMatchObject({ version: 2, bodyMd: 'First' });
  });

  it('is not queued on top of a tried edit it was not made from, and is held for review', async () => {
    const store = await storeWith(row);
    const platform = pagesPlatform(row);
    await recordCommand(store, editOf(1, 'First'));
    platform.down = true;
    await sync(store, platform);
    await recordCommand(store, stale());
    expect((await store.getOutbox(idOf(0x3002)))?.after).toBeUndefined();
    platform.down = false;
    expect((await sync(store, platform)).report).toMatchObject({ sent: 1, held: 1 });
    expect(platform.pages.get(row.id)).toMatchObject({ version: 2, bodyMd: 'First' });
  });
});

describe('the text a page shows when its edit is held or a later edit was discarded', () => {
  it('marks a held edit as held, not as waiting to be sent, on the replica row as base', async () => {
    const store = await storeWith(row);
    await recordCommand(store, editOf(1, 'First'));
    const first = (await store.getOutbox(idOf(0x3001)))!;
    await store.putOutbox({ ...first, state: 'held', held: { reason: 'stale_version' } });
    expect(await pageNow(store, row)).toEqual({
      title: 'Plan',
      bodyMd: 'First',
      base: { version: 1, title: 'Plan', bodyMd: 'Server text' },
      waiting: false,
      held: true,
    });
  });

  it('shows the waiting first edit after a later edit was discarded, and a new edit follows it', async () => {
    const store = await storeWith(row);
    const platform = pagesPlatform(row);
    await recordCommand(store, editOf(1, 'First'));
    platform.down = true;
    await sync(store, platform);
    await recordCommand(store, seenAs(editOf(2, 'Second'), 'First'));
    await discardEntry(store, idOf(0x3002));
    expect(await pageNow(store, row)).toMatchObject({ bodyMd: 'First', waiting: true });
    await recordCommand(store, seenAs(editOf(3, 'Third'), 'First'));
    expect((await store.getOutbox(idOf(0x3003)))?.after).toBe(idOf(0x3001));
    platform.down = false;
    expect((await sync(store, platform)).report).toMatchObject({ sent: 2, held: 0 });
    expect(platform.pages.get(row.id)).toMatchObject({ version: 3, bodyMd: 'Third' });
  });
});

describe('a waiting text replaced while the sync is sending the older text', () => {
  it('keeps the newer text as a follow-up after the sent one, and sends it next', async () => {
    const store = await storeWith(row);
    const platform = pagesPlatform(row);
    const listed = await recordCommand(store, editOf(1, 'First'));
    const server = fakeServer(platform.route);
    let replaced = false;
    const fetching: typeof fetch = async (input, init) => {
      if (!replaced) {
        replaced = true;
        await store.putOutbox({ ...listed, body: { ...listed.body, bodyMd: 'Second' } });
      }
      return server.fetch(input, init);
    };
    await replay({ fetch: fetching, store, refresh: async () => undefined });
    expect(platform.pages.get(row.id)).toMatchObject({ version: 2, bodyMd: 'First' });
    expect((await sync(store, platform)).report).toMatchObject({ sent: 1, held: 0 });
    expect(platform.pages.get(row.id)).toMatchObject({ version: 3, bodyMd: 'Second' });
  });
});
