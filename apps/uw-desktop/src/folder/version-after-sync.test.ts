import { describe, expect, it } from 'vitest';
import { replay } from '@uw/sync-client/outbox';
import { emptyMeta } from '@uw/sync-client/store';
import { idOf, page } from '@uw/sync-client/testing/rows';
import { pagesPlatform, type PagesPlatform } from '@uw/sync-client/testing/pages-platform';
import { fakeServer } from '@uw/sync-client/testing/server';
import type { DesktopStore } from '../store/owned-files.ts';
import { memoryDesktop } from '../testing/memory-ledger.ts';
import { fakeFolder, type FakeFolder } from '../testing/fake-folder.ts';
import { importFolder } from './import.ts';
import { parseFile } from './markdown.ts';
import { mirrorFolder } from './mirror.ts';

const PATH = '10-19/plan.md';
const now = new Date('2026-12-08T10:00:00.000Z');
const row = page(1, { slug: 'plan', title: 'Plan', bodyMd: 'Server text', status: 'draft' });

type World = {
  readonly store: DesktopStore;
  readonly folder: FakeFolder;
  readonly platform: PagesPlatform;
  readonly edit: (from: string, to: string) => Promise<void>;
  readonly send: () => ReturnType<typeof replay>;
};

async function worldOf(): Promise<World> {
  const store = memoryDesktop();
  await store.putMeta({ ...emptyMeta, held: ['10-19'] });
  await store.putRows('pages', [row]);
  const folder = fakeFolder('/notes');
  await mirrorFolder(store, folder, new Set());
  const platform = pagesPlatform(row);
  let ids = 0x5000;
  const deps = { uuid: () => idOf(++ids), now: () => now };
  const edit = async (from: string, to: string) => {
    folder.files.set(PATH, (folder.files.get(PATH) ?? '').replace(from, to));
    await importFolder(store, folder, [PATH], deps);
  };
  const send = () =>
    replay({ fetch: fakeServer(platform.route).fetch, store, refresh: async () => undefined });
  return { store, folder, platform, edit, send };
}

function versionIn(folder: FakeFolder): number | null {
  return parseFile(folder.files.get(PATH) ?? '')?.uwVersion ?? null;
}

describe('macOS report 12: uw_version in a page file after it syncs', () => {
  it('is the version the server now has, even before the pull brings the edit back', async () => {
    const world = await worldOf();
    await world.edit('Server text', 'First');
    await world.send();
    await mirrorFolder(world.store, world.folder, new Set());
    expect(world.platform.pages.get(row.id)?.version).toBe(2);
    expect(versionIn(world.folder)).toBe(2);
  });

  it('lets the next edit of that file through without a conflict with the first', async () => {
    const world = await worldOf();
    await world.edit('Server text', 'First');
    await world.send();
    await mirrorFolder(world.store, world.folder, new Set());
    await world.edit('First', 'Second');
    expect(await world.send()).toMatchObject({ sent: 1, held: 0, stopped: null });
    expect(world.platform.pages.get(row.id)).toMatchObject({ version: 3, bodyMd: 'Second' });
  });

  it('is the pulled version once the pull brings the edit back', async () => {
    const world = await worldOf();
    await world.edit('Server text', 'First');
    await world.send();
    await world.store.putRows('pages', [...world.platform.pages.values()]);
    await mirrorFolder(world.store, world.folder, new Set());
    expect(versionIn(world.folder)).toBe(2);
  });
});
