import { describe, expect, it } from 'vitest';
import { createPageCommandSchema, updatePageCommandSchema } from '@uw/contracts';
import { emptyMeta } from '@uw/sync-client/store';
import { idOf, page } from '@uw/sync-client/testing/rows';
import type { DesktopStore } from '../store/owned-files.ts';
import { memoryDesktop } from '../testing/memory-ledger.ts';
import { fakeFolder, type FakeFolder } from '../testing/fake-folder.ts';
import { replaceEntry } from './edits.ts';
import { importFolder } from './import.ts';
import { parseFile } from './markdown.ts';
import { mirrorFolder } from './mirror.ts';

const PATH = '10-19/page-1.md';
const now = new Date('2026-12-08T10:00:00.000Z');

type Setup = {
  store: DesktopStore;
  folder: FakeFolder;
  run: (paths: string[]) => ReturnType<typeof importFolder>;
};

async function setup(...rows: ReturnType<typeof page>[]): Promise<Setup> {
  const store = memoryDesktop();
  await store.putMeta({ ...emptyMeta, held: ['10-19'] });
  await store.putRows(
    'pages',
    rows.length === 0 ? [page(1, { frontmatter: { jd_category: '12' } })] : rows,
  );
  const folder = fakeFolder('/notes');
  await mirrorFolder(store, folder, new Set());
  let ids = 100;
  const deps = { uuid: () => idOf(++ids), now: () => now };
  return { store, folder, run: (paths) => importFolder(store, folder, paths, deps) };
}

function textOf(folder: FakeFolder, path: string): string {
  return folder.files.get(path) ?? '';
}

function everything(folder: FakeFolder, outbox: readonly unknown[]): string {
  return JSON.stringify([[...folder.files.values()], outbox]);
}

async function firstEdit(setup: Setup, state: 'sending' | 'held' | 'sent') {
  setup.folder.files.set(PATH, textOf(setup.folder, PATH).replace('Body 1', 'First'));
  await setup.run([PATH]);
  const [entry] = await setup.store.listOutbox();
  if (entry === undefined) throw new Error('no entry');
  const held = state === 'held' ? { reason: 'stale_version' } : null;
  await setup.store.putOutbox({ ...entry, state, held });
  return entry;
}

describe('a page file the person copied', () => {
  it('becomes a new page with the text written in the copy', async () => {
    const { store, folder, run } = await setup();
    const copy = '10-19/page-1-copy.md';
    folder.files.set(copy, textOf(folder, PATH).replace('Body 1', 'MY NEW WORK'));
    expect((await run([copy])).queued).toBe(1);
    const [entry] = await store.listOutbox();
    const body = createPageCommandSchema.parse(entry?.body);
    expect(body).toMatchObject({ slug: 'page-1-copy', bodyMd: 'MY NEW WORK' });
    expect(parseFile(textOf(folder, copy))).toMatchObject({
      uwId: body.pageId,
      bodyMd: 'MY NEW WORK',
    });
    expect(parseFile(textOf(folder, PATH))?.bodyMd).toBe('Body 1');
  });

  it('keeps a changed copy the platform cannot take, as the person wrote it', async () => {
    const { store, folder, run } = await setup(page(1));
    const copy = '10-19/page-1-copy.md';
    const text = textOf(folder, PATH).replace('Body 1', 'MY NEW WORK');
    folder.files.set(copy, text);
    const done = await run([copy]);
    expect(done.kept).toEqual([copy]);
    expect(textOf(folder, copy)).toBe(text);
    expect(await store.listOutbox()).toEqual([]);
    await mirrorFolder(store, folder, new Set(done.kept));
    expect(textOf(folder, copy)).toBe(text);
  });
});

describe('a page file the person renamed and changed', () => {
  it('saves the change to the page and puts the file back under its own name', async () => {
    const { store, folder, run } = await setup();
    const renamed = '10-19/renamed.md';
    folder.files.set(renamed, textOf(folder, PATH).replace('Body 1', 'EDITED'));
    folder.files.delete(PATH);
    await run([PATH, renamed]);
    const [entry] = await store.listOutbox();
    expect(updatePageCommandSchema.parse(entry?.body)).toMatchObject({
      pageId: idOf(1),
      bodyMd: 'EDITED',
    });
    expect([...folder.files.keys()]).toEqual([PATH]);
    expect(parseFile(textOf(folder, PATH))?.bodyMd).toBe('EDITED');
  });
});

describe('an edit that cannot be queued now', () => {
  it('keeps the text in the file while an earlier edit waits for review', async () => {
    const setupDone = await setup();
    const { folder, run } = setupDone;
    await firstEdit(setupDone, 'held');
    folder.files.set(PATH, textOf(folder, PATH).replace('First', 'SECOND TEXT'));
    const done = await run([PATH]);
    expect(textOf(folder, PATH)).toContain('SECOND TEXT');
    expect(done.kept).toEqual([PATH]);
    expect(done.notes).toEqual([
      `${PATH} has a change waiting for your review under Reconnect, so this edit was not sent yet. Your text stays in the file, and it goes to review too once that change is settled.`,
    ]);
  });

  it('keeps a file whose title was blanked, as the person wrote it', async () => {
    const { store, folder, run } = await setup();
    const text = textOf(folder, PATH).replace('"Page 1"', '"  "').replace('Body 1', 'Kept');
    folder.files.set(PATH, text);
    const done = await run([PATH]);
    expect(done.kept).toEqual([PATH]);
    expect(textOf(folder, PATH)).toBe(text);
    expect(await store.listOutbox()).toEqual([]);
  });

  it('keeps a file whose top cannot be read', async () => {
    const { folder, run } = await setup();
    const text = '---\nuw_id: broken\nNEW TEXT WITHOUT AN END';
    folder.files.set(PATH, text);
    const done = await run([PATH]);
    expect(done.kept).toEqual([PATH]);
    expect(textOf(folder, PATH)).toBe(text);
  });

  it('tries again when the waiting edit started sending just before the write', async () => {
    const setupDone = await setup();
    const entry = await firstEdit(setupDone, 'sending');
    expect(
      await replaceEntry(
        setupDone.store,
        { ...entry, state: 'waiting' },
        { title: 'T', bodyMd: 'B' },
      ),
    ).toBe('retry');
  });
});

describe('a file that cannot be read', () => {
  it('is left alone, and the other files are still saved', async () => {
    const { store, folder, run } = await setup(page(1), page(2));
    folder.files.set('10-19/aaa.md', 'x');
    folder.unreadable.add('10-19/aaa.md');
    const two = '10-19/page-2.md';
    folder.files.set(two, textOf(folder, two).replace('Body 2', 'EDIT TWO'));
    const done = await run(['10-19/aaa.md', two]);
    expect(done.queued).toBe(1);
    expect(done.kept).toEqual(['10-19/aaa.md']);
    expect(everything(folder, await store.listOutbox())).toContain('EDIT TWO');
  });
});

describe('an edit after a sent edit the pull has not brought back', () => {
  it('starts from the sent text, so it does not clash with the person own edit', async () => {
    const setupDone = await setup();
    const { store, folder, run } = setupDone;
    await firstEdit(setupDone, 'sent');
    folder.files.set(PATH, textOf(folder, PATH).replace('First', 'Second'));
    await run([PATH]);
    const second = (await store.listOutbox()).find((entry) => entry.state === 'waiting');
    expect(second?.base).toMatchObject({ version: 1, bodyMd: 'First' });
    expect(second?.body).toMatchObject({ bodyMd: 'Second' });
  });
});
