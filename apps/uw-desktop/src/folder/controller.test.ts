import { describe, expect, it } from 'vitest';
import { emptyMeta } from '@uw/sync-client/store';
import { idOf, page } from '@uw/sync-client/testing/rows';
import type { DesktopStore } from '../store/owned-files.ts';
import { memoryDesktop } from '../testing/memory-ledger.ts';
import { fakeFolder, type FakeFolder } from '../testing/fake-folder.ts';
import { createFolder, remember, type FolderControl } from './controller.ts';
import { mirrorFolder } from './mirror.ts';
import { unserialized } from './serial.ts';

const BAD = '10-19/aaa.md';
const TWO = '10-19/page-2.md';

type Rig = { store: DesktopStore; folder: FakeFolder; ctl: FolderControl; notes: string[] };

async function rig(): Promise<Rig> {
  const store = memoryDesktop();
  await store.putMeta({ ...emptyMeta, held: ['10-19'] });
  await store.putRows('pages', [page(1), page(2)]);
  const folder = fakeFolder('/notes');
  await mirrorFolder(store, folder, new Set());
  folder.files.set(BAD, 'not text');
  folder.unreadable.add(BAD);
  const notes: string[] = [];
  let ids = 100;
  const ctl = createFolder({
    folder,
    store,
    notes,
    serial: unserialized,
    hold: (work) => work(),
    uuid: () => idOf(++ids),
    now: () => new Date('2026-12-08T10:00:00.000Z'),
  });
  return { store, folder, ctl, notes };
}

function editTwo(folder: FakeFolder, text: string): void {
  folder.files.set(TWO, (folder.files.get(TWO) ?? '').replace('Body 2', text));
}

async function outboxText(store: DesktopStore): Promise<string> {
  return JSON.stringify(await store.listOutbox());
}

describe('one file that cannot be read', () => {
  it('does not cost the edits of other files that settled with it', async () => {
    const { store, folder, ctl } = await rig();
    folder.edit(BAD, 'not text');
    editTwo(folder, 'EDIT TWO');
    folder.settled.add(TWO);
    await ctl.mirror(true);
    await ctl.mirror(true);
    expect(folder.files.get(TWO)).toContain('EDIT TWO');
    expect(await outboxText(store)).toContain('EDIT TWO');
  });

  it('does not cost the edits made while the app was closed', async () => {
    const { store, folder, ctl } = await rig();
    editTwo(folder, 'CLOSED EDIT');
    await ctl.start();
    await ctl.mirror(true);
    expect(folder.files.get(TWO)).toContain('CLOSED EDIT');
    expect(await outboxText(store)).toContain('CLOSED EDIT');
    expect(folder.files.get(BAD)).toBe('not text');
  });
});

describe('files the app wrote itself', () => {
  it('drops the file of a page the pull removed, without a note', async () => {
    const { store, folder, ctl, notes } = await rig();
    folder.unreadable.clear();
    folder.files.delete(BAD);
    await ctl.start();
    folder.settled.add(TWO);
    await store.deleteRows('pages', [idOf(2)]);
    await ctl.mirror(true);
    expect([...folder.files.keys()]).toEqual(['10-19/page-1.md']);
    expect(notes).toEqual([]);
  });
});

describe('the notes the folder keeps', () => {
  it('keeps one copy of a note said again', () => {
    const notes: string[] = [];
    remember(notes, 'a');
    remember(notes, 'b');
    remember(notes, 'a');
    expect(notes).toEqual(['a', 'b']);
  });
});
