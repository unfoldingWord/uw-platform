import { describe, expect, it } from 'vitest';
import { SYNC_PROTOCOL } from '@uw/contracts';
import { idOf, page } from '@uw/sync-client/testing/rows';
import { parseFile, renderFile } from './folder/markdown.ts';
import { SETTINGS_PATH } from './screens/paths.ts';
import { bodyOf, platform, pulled, syncedMeta } from './testing/replies.ts';
import { desktopWorld, outcomeOf, submit, type World } from './testing/world.ts';

const PATH = '10-19/page-1.md';
const seedPages = async (store: World['store']) =>
  store.putRows('pages', [page(1), page(2, { jdArea: '60-69' })]);

function files(world: World): string[] {
  return [...world.bridge.folder.files.keys()].sort();
}

function choose(world: World, path: string): void {
  const input = world.document.querySelector<HTMLInputElement>(
    'form[data-command="choose_folder"] input[name="path"]',
  );
  if (input === null) throw new Error('no folder form');
  input.value = path;
  submit(world, 'form[data-command="choose_folder"]');
}

describe('choosing the markdown folder', () => {
  it('fills a chosen folder with the pages of ordinary areas only', async () => {
    const world = await desktopWorld({
      meta: { ...syncedMeta, held: ['10-19', '60-69'] },
      seed: seedPages,
      path: SETTINGS_PATH,
    });
    expect(files(world)).toEqual([]);
    choose(world, '/home/ana/notes');
    await world.desktop.settled();
    expect(files(world)).toEqual([PATH]);
    expect(world.document.body.textContent).toContain(
      'Your pages are kept as markdown files in /home/ana/notes.',
    );
    expect(world.document.querySelector('form[data-command="forget_folder"]')).not.toBeNull();
  });

  it('says in plain words when the folder cannot be used', async () => {
    const world = await desktopWorld({ meta: syncedMeta, path: SETTINGS_PATH });
    choose(world, 'notes');
    await world.desktop.settled();
    expect(outcomeOf(world, 'form[data-command="choose_folder"]')).toBe(
      'Type the full path of the folder, from the top of the disk.',
    );
  });

  it('stops using the folder and deletes the files it put there', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      seed: seedPages,
      folder: '/home/ana/notes',
      path: SETTINGS_PATH,
    });
    expect(files(world)).toEqual([PATH]);
    submit(world, 'form[data-command="forget_folder"]');
    await world.desktop.settled();
    expect(files(world)).toEqual([]);
    expect(world.bridge.folder.chosen).toBeNull();
    expect(world.document.querySelector('form[data-command="choose_folder"]')).not.toBeNull();
  });
});

describe('the folder follows the copy', () => {
  it('writes pages after a sync and sends an edit made in a file', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      folder: '/notes',
      answer: platform(pulled({ upserts: { pages: [page(1)] } })),
    });
    expect(files(world)).toEqual([PATH]);
    world.bridge.folder.edit(
      PATH,
      (world.bridge.folder.files.get(PATH) ?? '').replace('Body 1', 'Edited in Obsidian'),
    );
    await world.tick(1_000);
    const sent = world.bridge.requests.find(
      (request) => request.path === '/api/pages/commands/update_page',
    );
    expect(bodyOf(sent)).toMatchObject({ pageId: idOf(1), bodyMd: 'Edited in Obsidian' });
  });

  it('imports edits made while the app was closed before it syncs', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      seed: seedPages,
      folder: '/notes',
      owned: { [PATH]: renderFile(page(1)) },
      files: { [PATH]: `---\nuw_id: "${idOf(1)}"\nuw_version: 1\ntitle: "Page 1"\n---\nOffline` },
    });
    const [entry] = await world.store.listOutbox();
    expect(entry?.body).toMatchObject({ bodyMd: 'Offline', expectedVersion: 1 });
    expect(parseFile(world.bridge.folder.files.get(PATH) ?? '')?.bodyMd).toBe('Offline');
  });
});

describe('erasing the copy empties the folder', () => {
  it('deletes the files of an area the platform purges', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      seed: seedPages,
      folder: '/notes',
    });
    world.bridge.answer = platform(pulled({ areas: [], purge: ['10-19'] }));
    await world.tick(300_000);
    expect(files(world)).toEqual([]);
  });

  it('deletes the files when the copy is sealed at launch', async () => {
    const world = await desktopWorld({
      meta: { ...syncedMeta, lastSyncedAt: '2026-11-01T09:00:00.000Z' },
      seed: seedPages,
      folder: '/notes',
      owned: { [PATH]: `---\nuw_id: "${idOf(1)}"\nuw_version: 1\n---\nkept from last time` },
      files: {
        [PATH]: `---\nuw_id: "${idOf(1)}"\nuw_version: 1\n---\nkept from last time`,
        '10-19/mine.md': 'My own words, never sent',
      },
    });
    expect(files(world)).toEqual(['10-19/mine.md']);
  });

  it('deletes the files when the platform revokes this copy', async () => {
    const world = await desktopWorld({ meta: syncedMeta, seed: seedPages, folder: '/notes' });
    expect(files(world)).toEqual([PATH]);
    world.bridge.answer = platform({
      status: 200,
      json: { status: 'revoked', protocol: SYNC_PROTOCOL },
    });
    await world.tick(300_000);
    expect(files(world)).toEqual([]);
  });
});

describe('signing out or deleting a file in the folder', () => {
  it('deletes the files on sign out', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      seed: seedPages,
      folder: '/notes',
      path: '/desktop/sign-out',
    });
    submit(world, 'form[data-command="sign_out"]');
    await world.desktop.settled();
    expect(files(world)).toEqual([]);
  });

  it('puts back a deleted page file and says so on the settings screen', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      seed: seedPages,
      folder: '/notes',
      path: SETTINGS_PATH,
    });
    world.bridge.folder.edit(PATH, null);
    await world.tick(1_000);
    expect(files(world)).toEqual([PATH]);
    await world.desktop.router.redraw();
    expect(world.document.body.textContent).toContain(
      `${PATH} was deleted. Pages are not deleted from the folder, so it was put back.`,
    );
  });
});
