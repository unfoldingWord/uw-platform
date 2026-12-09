import { describe, expect, it } from 'vitest';
import { createPageCommandSchema, updatePageCommandSchema } from '@uw/contracts';
import { emptyMeta } from '@uw/sync-client/store';
import { idOf, page } from '@uw/sync-client/testing/rows';
import type { DesktopStore } from '../store/owned-files.ts';
import { memoryDesktop } from '../testing/memory-ledger.ts';
import { fakeFolder, type FakeFolder } from '../testing/fake-folder.ts';
import { importFolder } from './import.ts';
import { parseFile } from './markdown.ts';
import { mirrorFolder } from './mirror.ts';

const PATH = '10-19/page-1.md';
const NEW = '10-19/trip-report.md';
const now = new Date('2026-12-08T10:00:00.000Z');

type Setup = {
  store: DesktopStore;
  folder: FakeFolder;
  run: (paths: string[]) => ReturnType<typeof importFolder>;
};

async function setup(...rows: ReturnType<typeof page>[]): Promise<Setup> {
  const store = memoryDesktop();
  await store.putMeta({ ...emptyMeta, held: ['10-19', '60-69'] });
  await store.putRows('pages', rows.length === 0 ? [page(1)] : rows);
  const folder = fakeFolder('/notes');
  await mirrorFolder(store, folder, new Set());
  let ids = 100;
  const deps = { uuid: () => idOf(++ids), now: () => now };
  return { store, folder, run: (paths) => importFolder(store, folder, paths, deps) };
}

function edited(folder: FakeFolder, path: string, change: (text: string) => string): void {
  folder.files.set(path, change(folder.files.get(path) ?? ''));
}

describe('an edit made in the folder', () => {
  it('becomes one update_page with the base the store had at the first edit', async () => {
    const { store, folder, run } = await setup();
    edited(folder, PATH, (text) => text.replace('Body 1', 'Body from the folder'));
    expect((await run([PATH])).queued).toBe(1);
    const [entry] = await store.listOutbox();
    expect(entry?.base).toEqual({
      kind: 'page_edit',
      pageId: idOf(1),
      version: 1,
      title: 'Page 1',
      bodyMd: 'Body 1',
    });
    const body = updatePageCommandSchema.parse(entry?.body);
    expect(body).toMatchObject({
      expectedVersion: 1,
      title: 'Page 1',
      bodyMd: 'Body from the folder',
    });
  });

  it('replaces the waiting edit of the same page and keeps its base and request', async () => {
    const { store, folder, run } = await setup();
    edited(folder, PATH, (text) => text.replace('Body 1', 'First'));
    await run([PATH]);
    const [first] = await store.listOutbox();
    await store.putRows('pages', [page(1, { version: 2, bodyMd: 'Theirs' })]);
    edited(folder, PATH, (text) =>
      text.replace('First', 'Second').replace('"Page 1"', '"Renamed"'),
    );
    await run([PATH]);
    const entries = await store.listOutbox();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.id).toBe(first?.id);
    expect(entries[0]?.base).toEqual(first?.base);
    expect(entries[0]?.body).toMatchObject({
      expectedVersion: 1,
      title: 'Renamed',
      bodyMd: 'Second',
    });
  });
});

describe('an edit that changes nothing or more than it may', () => {
  it('does nothing when the file still says what the page says', async () => {
    const { store, run } = await setup();
    expect(await run([PATH])).toEqual({ queued: 0, retry: [], kept: [], unpulled: [], notes: [] });
    expect(await store.listOutbox()).toEqual([]);
  });

  it('keeps the title and text but puts back a changed id, version or frontmatter', async () => {
    const { store, folder, run } = await setup(page(1, { frontmatter: { jd_category: '12' } }));
    edited(folder, PATH, (text) =>
      text
        .replace('uw_version: 1', 'uw_version: 7')
        .replace('"12"', '"13"')
        .replace('Body 1', 'New'),
    );
    const done = await run([PATH]);
    expect(done.notes).toEqual([
      `Only the title and the text of ${PATH} are saved from the folder. The rest of its top was put back.`,
    ]);
    const [entry] = await store.listOutbox();
    expect(entry?.body).toMatchObject({ bodyMd: 'New', frontmatter: { jd_category: '12' } });
    expect(parseFile(folder.files.get(PATH) ?? '')).toMatchObject({ uwVersion: 1, bodyMd: 'New' });
    expect(folder.files.get(PATH)).toContain('jd_category: "12"');
  });
});

describe('an edit the folder cannot keep', () => {
  it('keeps a file whose title was blanked as it is, and saves nothing', async () => {
    const { store, folder, run } = await setup();
    edited(folder, PATH, (text) => text.replace('"Page 1"', '"  "'));
    const done = await run([PATH]);
    expect(done.notes).toEqual([
      `${PATH} could not be saved. Check that it has a title. Your text stays in the file, and the app leaves the file alone until you change it.`,
    ]);
    expect(await store.listOutbox()).toEqual([]);
    expect(parseFile(folder.files.get(PATH) ?? '')?.title).toBe('  ');
  });

  it('waits while the earlier edit of the page is being sent', async () => {
    const { store, folder, run } = await setup();
    edited(folder, PATH, (text) => text.replace('Body 1', 'First'));
    await run([PATH]);
    const [entry] = await store.listOutbox();
    if (entry === undefined) throw new Error('no entry');
    await store.putOutbox({ ...entry, state: 'sending' });
    edited(folder, PATH, (text) => text.replace('First', 'Second'));
    expect((await run([PATH])).retry).toEqual([PATH]);
    expect((await store.listOutbox())[0]?.body).toMatchObject({ bodyMd: 'First' });
  });

  it('does not send an edit while an earlier one waits for review, and keeps the file', async () => {
    const { store, folder, run } = await setup();
    edited(folder, PATH, (text) => text.replace('Body 1', 'First'));
    await run([PATH]);
    const [entry] = await store.listOutbox();
    if (entry === undefined) throw new Error('no entry');
    await store.putOutbox({ ...entry, state: 'held', held: { reason: 'stale_version' } });
    edited(folder, PATH, (text) => text.replace('First', 'Second'));
    const done = await run([PATH]);
    expect(done.notes).toEqual([
      `${PATH} has a change waiting for your review under Reconnect, so this edit was not sent yet. Your text stays in the file, and it goes to review too once that change is settled.`,
    ]);
    expect(parseFile(folder.files.get(PATH) ?? '')?.bodyMd).toBe('Second');
    expect((await store.listOutbox())[0]?.body).toMatchObject({ bodyMd: 'First' });
  });
});

describe('deleting or moving a page file', () => {
  it('puts a deleted file back and says so', async () => {
    const { store, folder, run } = await setup();
    folder.files.delete(PATH);
    const done = await run([PATH]);
    expect(done.notes).toEqual([
      `${PATH} was deleted. Pages are not deleted from the folder, so it was put back.`,
    ]);
    expect(parseFile(folder.files.get(PATH) ?? '')?.uwId).toBe(idOf(1));
    expect(await store.listOutbox()).toEqual([]);
  });

  it('puts a renamed file back under its own name', async () => {
    const { folder, run } = await setup();
    const text = folder.files.get(PATH) ?? '';
    folder.files.delete(PATH);
    folder.files.set('10-19/new-name.md', text);
    const done = await run(['10-19/new-name.md', PATH]);
    expect([...folder.files.keys()]).toEqual([PATH]);
    expect(done.notes).toContain(
      '10-19/new-name.md is a page moved or renamed in the folder. Pages keep their place, so it was put back.',
    );
  });
});

describe('a new file in the folder', () => {
  it('becomes a draft page in the area of its folder, and the file gets its id', async () => {
    const { store, folder, run } = await setup();
    folder.files.set(NEW, '---\ntitle: Trip report\njd_category: 12\n---\nWe went.\n');
    expect((await run([NEW])).queued).toBe(1);
    const [entry] = await store.listOutbox();
    const body = createPageCommandSchema.parse(entry?.body);
    expect(body).toMatchObject({
      type: 'knowledge',
      jdArea: '10-19',
      slug: 'trip-report',
      title: 'Trip report',
      frontmatter: { jd_category: '12' },
      bodyMd: 'We went.\n',
      status: 'draft',
      parentId: null,
    });
    expect(parseFile(folder.files.get(NEW) ?? '')).toMatchObject({
      uwId: body.pageId,
      uwVersion: null,
    });
  });

  it('folds later edits of the draft into the same draft', async () => {
    const { store, folder, run } = await setup();
    folder.files.set(NEW, '---\njd_category: "12"\n---\nOne\n');
    await run([NEW]);
    edited(folder, NEW, (text) => text.replace('One', 'Two'));
    await run([NEW]);
    const entries = await store.listOutbox();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.body).toMatchObject({ title: 'trip-report', bodyMd: 'Two\n' });
  });
});

describe('a new file the platform cannot take', () => {
  it('asks for a category of the area and leaves the file alone without one', async () => {
    const { store, folder, run } = await setup();
    folder.files.set(NEW, '---\njd_category: "23"\n---\nText');
    const done = await run([NEW]);
    expect(done.notes).toEqual([
      `${NEW} was not sent. A new page needs a jd_category of 10-19 in its frontmatter, like jd_category: "12".`,
    ]);
    expect(folder.files.get(NEW)).toBe('---\njd_category: "23"\n---\nText');
    expect(await store.listOutbox()).toEqual([]);
  });

  it('asks for a file name the platform can use as a slug', async () => {
    const { store, folder, run } = await setup();
    folder.files.set('10-19/Trip Report.md', '---\njd_category: "12"\n---\nText');
    const done = await run(['10-19/Trip Report.md']);
    expect(done.notes).toEqual([
      '10-19/Trip Report.md was not sent. Name a new page file with lowercase letters, digits and hyphens, like trip-report.md.',
    ]);
    expect(await store.listOutbox()).toEqual([]);
  });

  it('cannot add a page to an area this computer does not keep', async () => {
    const { store, folder, run } = await setup();
    folder.files.set('30-39/idea.md', '---\njd_category: "31"\n---\nText');
    const done = await run(['30-39/idea.md']);
    expect(done.notes).toEqual([
      '30-39/idea.md was not sent. Pages cannot be added to 30-39 from this computer.',
    ]);
    expect(await store.listOutbox()).toEqual([]);
  });

  it('never reads a file in a sensitive area', async () => {
    const { store, folder, run } = await setup();
    folder.files.set('60-69/secret.md', '---\njd_category: "61"\n---\nText');
    expect(await run(['60-69/secret.md'])).toEqual({
      queued: 0,
      retry: [],
      kept: [],
      unpulled: [],
      notes: [],
    });
    expect(await store.listOutbox()).toEqual([]);
  });
});
