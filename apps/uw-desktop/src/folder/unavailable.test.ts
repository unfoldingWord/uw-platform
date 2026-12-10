import { describe, expect, it } from 'vitest';
import { emptyMeta, type ReplicaMeta } from '@uw/sync-client/store';
import { idOf, page } from '@uw/sync-client/testing/rows';
import { ownerCursor } from '@uw/sync-client/testing/owner';
import { DESKTOP_ENDPOINT } from '../screens/paths.ts';
import type { DesktopStore } from '../store/owned-files.ts';
import { openSqliteStore } from '../store/sqlite-store.ts';
import { useDiskStores } from '../store/testing/disk.ts';
import { fakeFolder, type FakeFolder } from '../testing/fake-folder.ts';
import { createFolder } from './controller.ts';
import { fannedOut, folderFanout } from './fanout.ts';
import { unserialized } from './serial.ts';

const PATH = '10-19/page-1.md';
const MINE = '10-19/mine.md';
const UNDELETED =
  'The files in your markdown folder could not all be deleted. Delete them by hand.';
const LEFT_AWAY =
  'The folder you used before could not be reached, so the files the app put there are still in it. If you choose that folder again, the app brings those files up to date, sends any changes you made in them, and deletes the files of pages it no longer keeps.';
const now = new Date('2026-12-08T10:00:00.000Z');
const pulled: ReplicaMeta = {
  ...emptyMeta,
  cursor: ownerCursor,
  held: ['10-19'],
  lastSyncedAt: '2026-12-08T09:59:00.000Z',
};
const { port } = useDiskStores();

function launch(folder: FakeFolder, store: DesktopStore, notes: string[]) {
  let ids = 100;
  return createFolder({
    folder,
    store,
    notes,
    serial: unserialized,
    hold: (work) => work(),
    uuid: () => idOf(++ids),
    now: () => now,
  });
}

async function erasedWhileAway() {
  const notes: string[] = [];
  const folder = fakeFolder('/notes');
  folder.files.set(MINE, '---\ntitle: Mine\n---\nMy own words');
  const inner = await openSqliteStore(port());
  const store = fannedOut(
    inner,
    folderFanout(folder, (note) => notes.unshift(note)),
  );
  await store.putMeta(pulled);
  await store.putRows('pages', [page(1)]);
  await launch(folder, store, []).start();
  expect([...folder.files.keys()].sort()).toEqual([MINE, PATH]);
  folder.away = true;
  await store.erase();
  return { folder, store, notes };
}

function choose(folder: FakeFolder, store: DesktopStore, notes: string[], path: string) {
  const action = launch(folder, store, notes).actions().get(`${DESKTOP_ENDPOINT}/choose_folder`);
  return action?.(new Map([['path', path]]));
}

describe('erasing the copy while its markdown folder is unavailable', () => {
  it('says the erasure is incomplete and keeps a record of each file to delete', async () => {
    const { folder, store, notes } = await erasedWhileAway();
    expect(notes).toEqual([UNDELETED]);
    expect(folder.files.has(PATH)).toBe(true);
    expect(await store.listOwned()).toEqual([
      { path: PATH, pageId: idOf(1), area: '10-19', version: null, text: null, next: null },
    ]);
  });

  it('deletes the files at the next launch that finds the folder, and keeps files it never wrote', async () => {
    const { folder, store } = await erasedWhileAway();
    folder.away = false;
    await launch(folder, store, []).start();
    expect([...folder.files.keys()]).toEqual([MINE]);
    expect(await store.listOwned()).toEqual([]);
  });

  it('deletes the files when the person chooses the same folder again', async () => {
    const { folder, store } = await erasedWhileAway();
    await choose(folder, store, [], '/notes');
    expect([...folder.files.keys()]).toEqual([MINE]);
    expect(await store.listOwned()).toEqual([]);
  });

  it('keeps the old folder’s record when the person chooses another, and deletes its files once that folder is chosen again', async () => {
    const { folder, store } = await erasedWhileAway();
    const notes: string[] = [];
    await choose(folder, store, notes, '/elsewhere');
    expect(notes).toContain(LEFT_AWAY);
    await launch(folder, store, []).actions().get(`${DESKTOP_ENDPOINT}/forget_folder`)?.(new Map());
    await choose(folder, store, [], '/notes');
    expect([...folder.files.keys()]).toEqual([MINE]);
    expect(await store.listOwned()).toEqual([]);
  });

  it('still deletes the old folder’s files after the copy is erased while another folder is used', async () => {
    const folder = fakeFolder('/notes');
    const store = fannedOut(
      await openSqliteStore(port()),
      folderFanout(folder, () => undefined),
    );
    await store.putMeta(pulled);
    await store.putRows('pages', [page(1)]);
    await launch(folder, store, []).start();
    folder.away = true;
    await choose(folder, store, [], '/elsewhere');
    await store.erase();
    await launch(folder, store, []).actions().get(`${DESKTOP_ENDPOINT}/forget_folder`)?.(new Map());
    await choose(folder, store, [], '/notes');
    expect([...folder.files.keys()]).toEqual([]);
    expect(await store.listOwned()).toEqual([]);
  });
});

type Moment = 'before' | 'while';

async function editedAndLeft(moment: Moment) {
  const folder = fakeFolder('/notes');
  const store = fannedOut(
    await openSqliteStore(port()),
    folderFanout(folder, () => undefined),
  );
  await store.putMeta(pulled);
  await store.putRows('pages', [page(1)]);
  await launch(folder, store, []).start();
  const unsent = (folder.files.get(PATH) ?? '').replace('Body 1', 'Unsent words');
  if (moment === 'before') folder.files.set(PATH, unsent);
  folder.away = true;
  await choose(folder, store, [], '/elsewhere');
  await launch(folder, store, []).actions().get(`${DESKTOP_ENDPOINT}/forget_folder`)?.(new Map());
  if (moment === 'while') folder.elsewhere.get('/notes')?.set(PATH, unsent);
  const notes: string[] = [];
  await choose(folder, store, notes, '/notes');
  return { folder, store, notes };
}

describe('choosing another folder while the saved one is unavailable', () => {
  async function expectSent(moment: Moment) {
    const { folder, store } = await editedAndLeft(moment);
    expect(folder.files.get(PATH)).toContain('Unsent words');
    expect(await store.listOutbox()).toEqual([
      expect.objectContaining({
        body: expect.objectContaining({ pageId: idOf(1), bodyMd: 'Unsent words' }),
      }),
    ]);
  }

  it('keeps and sends an edit made in the old folder before it became unreachable', () =>
    expectSent('before'));

  it('keeps and sends an edit made in the old folder while it was unreachable', () =>
    expectSent('while'));

  it('deletes the old folder’s file of a page the copy no longer keeps once that folder is chosen again', async () => {
    const folder = fakeFolder('/notes');
    const store = fannedOut(
      await openSqliteStore(port()),
      folderFanout(folder, () => undefined),
    );
    await store.putMeta(pulled);
    await store.putRows('pages', [page(1)]);
    await launch(folder, store, []).start();
    folder.away = true;
    await choose(folder, store, [], '/elsewhere');
    await launch(folder, store, []).actions().get(`${DESKTOP_ENDPOINT}/forget_folder`)?.(new Map());
    await store.deleteRows('pages', [idOf(1)]);
    await choose(folder, store, [], '/notes');
    await launch(folder, store, []).mirror(true);
    expect([...folder.files.keys()]).toEqual([]);
    expect(await store.listOwned()).toEqual([]);
  });
});
