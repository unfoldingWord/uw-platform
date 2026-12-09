import { describe, expect, it } from 'vitest';
import type { OutboxEntry } from '@uw/contracts';
import { emptyMeta } from '@uw/sync-client/store';
import { idOf, page } from '@uw/sync-client/testing/rows';
import type { DesktopStore } from '../store/owned-files.ts';
import { memoryDesktop } from '../testing/memory-ledger.ts';
import { fakeFolder } from '../testing/fake-folder.ts';
import { parseFile } from './markdown.ts';
import { mirrorFolder } from './mirror.ts';

async function storeWith(...rows: ReturnType<typeof page>[]): Promise<DesktopStore> {
  const store = memoryDesktop();
  await store.putRows('pages', rows);
  return store;
}

function pendingEdit(n: number, title: string, bodyMd: string, version = 1): OutboxEntry {
  const id = idOf(500 + n);
  return {
    id,
    endpoint: '/api/pages/commands',
    command: 'update_page',
    body: {
      command: 'update_page',
      requestId: id,
      pageId: idOf(n),
      expectedVersion: version,
      slug: `page-${n}`,
      title,
      parentId: null,
      frontmatter: {},
      bodyMd,
      status: 'active',
    },
    base: { kind: 'page_edit', pageId: idOf(n), version, title: `Page ${n}`, bodyMd: `Body ${n}` },
    recordedAt: '2026-12-08T09:30:00.000Z',
    state: 'waiting',
    held: null,
  };
}

describe('the folder mirror', () => {
  it('writes each page of an ordinary area as <area>/<slug>.md', async () => {
    const store = await storeWith(page(1), page(2, { jdArea: '20-29', slug: 'plan' }));
    const folder = fakeFolder('/notes');
    await mirrorFolder(store, folder, new Set());
    expect([...folder.files.keys()].sort()).toEqual(['10-19/page-1.md', '20-29/plan.md']);
    expect(parseFile(folder.files.get('20-29/plan.md') ?? '')).toMatchObject({
      uwId: idOf(2),
      uwVersion: 1,
      title: 'Page 2',
      bodyMd: 'Body 2',
    });
  });

  it('never writes a sensitive area, even a held one, nor a collection entry', async () => {
    const store = await storeWith(
      page(1, { jdArea: '60-69' }),
      page(2, { jdArea: '70-79' }),
      page(3, { collectionId: idOf(90) }),
    );
    const folder = fakeFolder('/notes');
    await mirrorFolder(store, folder, new Set());
    expect(folder.files.size).toBe(0);
  });

  it('moves the file when the platform renames a page, and drops a page that left', async () => {
    const store = await storeWith(page(1), page(2));
    const folder = fakeFolder('/notes');
    await mirrorFolder(store, folder, new Set());
    await store.putRows('pages', [page(1, { slug: 'renamed', jdArea: '20-29', version: 2 })]);
    await store.deleteRows('pages', [idOf(2)]);
    await mirrorFolder(store, folder, new Set());
    expect([...folder.files.keys()]).toEqual(['20-29/renamed.md']);
  });

  it('leaves a file of the person that has no page id alone', async () => {
    const store = await storeWith(page(1));
    const folder = fakeFolder('/notes');
    folder.files.set('10-19/mine.md', 'my own notes');
    await mirrorFolder(store, folder, new Set());
    expect(folder.files.get('10-19/mine.md')).toBe('my own notes');
  });

  it('rewrites only files whose text changed', async () => {
    const store = await storeWith(page(1), page(2));
    const folder = fakeFolder('/notes');
    await mirrorFolder(store, folder, new Set());
    await store.putRows('pages', [page(2, { bodyMd: 'New body', version: 2 })]);
    folder.writes.length = 0;
    await mirrorFolder(store, folder, new Set());
    expect(folder.writes).toEqual(['10-19/page-2.md']);
  });
});

describe('the folder mirror and edits not sent yet', () => {
  it('never overwrites a file with an unsent edit when a pull changes the page', async () => {
    const store = await storeWith(page(1));
    await store.putOutbox(pendingEdit(1, 'My title', 'My edit'));
    const folder = fakeFolder('/notes');
    await mirrorFolder(store, folder, new Set());
    await store.putRows('pages', [page(1, { title: 'Theirs', bodyMd: 'Their body', version: 2 })]);
    folder.writes.length = 0;
    await mirrorFolder(store, folder, new Set());
    expect(folder.writes).toEqual([]);
    expect(parseFile(folder.files.get('10-19/page-1.md') ?? '')).toMatchObject({
      uwVersion: 1,
      title: 'My title',
      bodyMd: 'My edit',
    });
  });

  it('shows an edit made in the app screens in the file', async () => {
    const store = await storeWith(page(1));
    const folder = fakeFolder('/notes');
    await mirrorFolder(store, folder, new Set());
    await store.putOutbox(pendingEdit(1, 'Page 1', 'Typed in the app'));
    await mirrorFolder(store, folder, new Set());
    expect(parseFile(folder.files.get('10-19/page-1.md') ?? '')?.bodyMd).toBe('Typed in the app');
  });

  it('keeps showing a sent edit until the pull brings the new version', async () => {
    const store = await storeWith(page(1));
    await store.putOutbox({ ...pendingEdit(1, 'Page 1', 'Sent text'), state: 'sent' });
    const folder = fakeFolder('/notes');
    await mirrorFolder(store, folder, new Set());
    expect(parseFile(folder.files.get('10-19/page-1.md') ?? '')?.bodyMd).toBe('Sent text');
    await store.putRows('pages', [page(1, { bodyMd: 'Sent text', version: 2 })]);
    await mirrorFolder(store, folder, new Set());
    expect(parseFile(folder.files.get('10-19/page-1.md') ?? '')?.uwVersion).toBe(2);
  });

  it('skips a file the person is still changing', async () => {
    const store = await storeWith(page(1));
    const folder = fakeFolder('/notes');
    folder.files.set('10-19/page-1.md', 'half typed');
    await mirrorFolder(store, folder, new Set(['10-19/page-1.md']));
    expect(folder.files.get('10-19/page-1.md')).toBe('half typed');
  });
});

describe('the folder mirror and files it cannot read or must not bring back', () => {
  it('leaves a file it cannot read and still writes the others', async () => {
    const store = await storeWith(page(1), page(2));
    const folder = fakeFolder('/notes');
    folder.files.set('10-19/page-1.md', 'far too large');
    folder.unreadable.add('10-19/page-1.md');
    folder.files.set('10-19/old.md', 'unreadable too');
    folder.unreadable.add('10-19/old.md');
    await mirrorFolder(store, folder, new Set());
    expect(folder.files.get('10-19/page-1.md')).toBe('far too large');
    expect(folder.files.get('10-19/old.md')).toBe('unreadable too');
    expect(parseFile(folder.files.get('10-19/page-2.md') ?? '')?.bodyMd).toBe('Body 2');
  });

  it('does not write back a waiting new page of an area this copy no longer keeps', async () => {
    const store = await storeWith();
    await store.putMeta({ ...emptyMeta, held: ['20-29'] });
    const id = idOf(700);
    await store.putOutbox({
      id,
      endpoint: '/api/pages/commands',
      command: 'create_page',
      body: {
        command: 'create_page',
        requestId: id,
        pageId: idOf(701),
        type: 'knowledge',
        jdArea: '10-19',
        slug: 'new-one',
        title: 'New one',
        parentId: null,
        frontmatter: { jd_category: '12' },
        bodyMd: 'Mine',
        status: 'draft',
      },
      base: { kind: 'none' },
      recordedAt: '2026-12-08T09:30:00.000Z',
      state: 'waiting',
      held: null,
    });
    const folder = fakeFolder('/notes');
    await mirrorFolder(store, folder, new Set());
    expect([...folder.files.keys()]).toEqual([]);
  });
});
