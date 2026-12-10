import { describe, expect, it } from 'vitest';
import { createPageCommandSchema, updatePageCommandSchema, type SyncPage } from '@uw/contracts';
import { replay } from '@uw/sync-client/outbox';
import { emptyMeta } from '@uw/sync-client/store';
import { idOf, page } from '@uw/sync-client/testing/rows';
import { accepted, fakeServer, refused, type Answer } from '@uw/sync-client/testing/server';
import type { DesktopStore } from '../store/owned-files.ts';
import { memoryDesktop } from '../testing/memory-ledger.ts';
import { fakeFolder, type FakeFolder } from '../testing/fake-folder.ts';
import { importFolder } from './import.ts';
import { parseFile } from './markdown.ts';
import { mirrorFolder } from './mirror.ts';

const PATH = '10-19/page-1.md';
const NEW = '10-19/trip-report.md';
const now = new Date('2026-12-08T10:00:00.000Z');

type Platform = {
  readonly pages: Map<string, SyncPage>;
  loseNextAnswer: boolean;
  down: boolean;
  readonly route: (path: string, body: unknown) => Answer;
};

function created(body: unknown): SyncPage {
  const command = createPageCommandSchema.parse(body);
  return page(1, {
    id: command.pageId,
    jdArea: command.jdArea,
    slug: command.slug,
    title: command.title,
    frontmatter: command.frontmatter,
    bodyMd: command.bodyMd,
    status: command.status,
  });
}

function updated(pages: Map<string, SyncPage>, body: unknown): SyncPage | null {
  const command = updatePageCommandSchema.parse(body);
  const current = pages.get(command.pageId);
  if (current === undefined || current.version !== command.expectedVersion) return null;
  return { ...current, title: command.title, bodyMd: command.bodyMd, version: current.version + 1 };
}

function platformOf(...rows: SyncPage[]): Platform {
  const pages = new Map(rows.map((row) => [row.id, row]));
  const committed = new Set<string>();
  const platform: Platform = {
    pages,
    loseNextAnswer: false,
    down: false,
    route: (path, body) => {
      if (platform.down) return 'network';
      const requestId = String(new Map(Object.entries(body as object)).get('requestId'));
      if (committed.has(requestId)) return accepted(requestId);
      const next = path.endsWith('/create_page') ? created(body) : updated(pages, body);
      if (next === null) return refused('stale_version');
      pages.set(next.id, next);
      committed.add(requestId);
      if (!platform.loseNextAnswer) return accepted(requestId);
      platform.loseNextAnswer = false;
      return 'network';
    },
  };
  return platform;
}

type Setup = {
  readonly store: DesktopStore;
  readonly folder: FakeFolder;
  readonly platform: Platform;
  readonly sync: () => Promise<void>;
  readonly pull: () => Promise<void>;
  readonly run: (paths: string[]) => ReturnType<typeof importFolder>;
};

async function setup(...rows: SyncPage[]): Promise<Setup> {
  const store = memoryDesktop();
  await store.putMeta({ ...emptyMeta, held: ['10-19'] });
  await store.putRows('pages', rows);
  const folder = fakeFolder('/notes');
  await mirrorFolder(store, folder, new Set());
  const platform = platformOf(...rows);
  let ids = 100;
  const deps = { uuid: () => idOf(++ids), now: () => now };
  const pull = async () => {
    await store.putRows('pages', [...platform.pages.values()]);
    await mirrorFolder(store, folder, new Set());
  };
  const sync = async () => {
    const server = fakeServer(platform.route);
    await replay({ fetch: server.fetch, store, refresh: async () => undefined });
    await pull();
  };
  const run = (paths: string[]) => importFolder(store, folder, paths, deps);
  return { store, folder, platform, sync, pull, run };
}

function edited(folder: FakeFolder, path: string, change: (text: string) => string): void {
  folder.files.set(path, change(folder.files.get(path) ?? ''));
}

async function lostAnswer(setup: Setup): Promise<void> {
  setup.platform.loseNextAnswer = true;
  const server = fakeServer(setup.platform.route);
  await replay({ fetch: server.fetch, store: setup.store, refresh: async () => undefined });
}

describe('a folder edit after an earlier draft whose answer was lost', () => {
  it('applies the second text on top of a draft the server already created', async () => {
    const world = await setup();
    world.folder.files.set(NEW, '---\ntitle: Trip report\njd_category: "12"\n---\nFirst text\n');
    await world.run([NEW]);
    await lostAnswer(world);
    await world.pull();
    edited(world.folder, NEW, (text) => text.replace('First text', 'Second text'));
    expect((await world.run([NEW])).queued).toBe(1);
    await world.sync();
    const [server] = [...world.platform.pages.values()];
    expect(server).toMatchObject({ version: 2, bodyMd: 'Second text\n' });
    expect(parseFile(world.folder.files.get(NEW) ?? '')?.bodyMd).toBe('Second text\n');
  });

  it('applies the second text on top of a draft created but not pulled yet', async () => {
    const world = await setup();
    world.folder.files.set(NEW, '---\ntitle: Trip report\njd_category: "12"\n---\nFirst text\n');
    await world.run([NEW]);
    await lostAnswer(world);
    edited(world.folder, NEW, (text) => text.replace('First text', 'Second text'));
    expect((await world.run([NEW])).queued).toBe(1);
    expect(parseFile(world.folder.files.get(NEW) ?? '')?.bodyMd).toBe('Second text\n');
    await world.sync();
    const [server] = [...world.platform.pages.values()];
    expect(server).toMatchObject({ version: 2, bodyMd: 'Second text\n' });
    expect(parseFile(world.folder.files.get(NEW) ?? '')?.bodyMd).toBe('Second text\n');
  });
});

describe('a folder edit after an earlier update whose answer was lost', () => {
  it('applies the second edit on top of an update the server already made', async () => {
    const world = await setup(page(1));
    edited(world.folder, PATH, (text) => text.replace('Body 1', 'First text'));
    await world.run([PATH]);
    await lostAnswer(world);
    await world.pull();
    edited(world.folder, PATH, (text) => text.replace('First text', 'Second text'));
    expect((await world.run([PATH])).queued).toBe(1);
    await world.sync();
    expect(world.platform.pages.get(idOf(1))).toMatchObject({ version: 3, bodyMd: 'Second text' });
    expect(parseFile(world.folder.files.get(PATH) ?? '')?.bodyMd).toBe('Second text');
  });

  it('applies the second edit on top of an update made but not pulled yet', async () => {
    const world = await setup(page(1));
    edited(world.folder, PATH, (text) => text.replace('Body 1', 'First text'));
    await world.run([PATH]);
    await lostAnswer(world);
    edited(world.folder, PATH, (text) => text.replace('First text', 'Second text'));
    expect((await world.run([PATH])).queued).toBe(1);
    await world.sync();
    expect(world.platform.pages.get(idOf(1))).toMatchObject({ version: 3, bodyMd: 'Second text' });
    expect(parseFile(world.folder.files.get(PATH) ?? '')?.bodyMd).toBe('Second text');
  });

  it('never changes the body or request id of a command already sent once', async () => {
    const world = await setup(page(1));
    edited(world.folder, PATH, (text) => text.replace('Body 1', 'First text'));
    await world.run([PATH]);
    await lostAnswer(world);
    const [sent] = await world.store.listOutbox();
    edited(world.folder, PATH, (text) => text.replace('First text', 'Second text'));
    await world.run([PATH]);
    const entries = await world.store.listOutbox();
    expect(entries).toHaveLength(2);
    expect(entries[0]?.id).toBe(sent?.id);
    expect(entries[0]?.body).toEqual(sent?.body);
    expect(entries[1]?.id).not.toBe(sent?.id);
  });
});

describe('a folder edit after an earlier update that never arrived', () => {
  it('is held for review with it when a colleague changed the page meanwhile', async () => {
    const world = await setup(page(1));
    edited(world.folder, PATH, (text) => text.replace('Body 1', 'First text'));
    await world.run([PATH]);
    world.platform.down = true;
    await world.sync();
    edited(world.folder, PATH, (text) => text.replace('First text', 'Second text'));
    expect((await world.run([PATH])).queued).toBe(1);
    const theirs = { ...page(1), version: 2, bodyMd: 'Theirs' };
    world.platform.pages.set(idOf(1), theirs);
    world.platform.down = false;
    const server = fakeServer(world.platform.route);
    const refresh = () => world.store.putRows('pages', [...world.platform.pages.values()]);
    await replay({ fetch: server.fetch, store: world.store, refresh });
    expect(world.platform.pages.get(idOf(1))).toMatchObject({ version: 2, bodyMd: 'Theirs' });
    const states = (await world.store.listOutbox()).map((entry) => entry.held?.reason);
    expect(states).toEqual(['conflict', 'conflict']);
    await mirrorFolder(world.store, world.folder, new Set());
    expect(parseFile(world.folder.files.get(PATH) ?? '')?.bodyMd).toBe('Second text');
  });
});

describe('a folder edit of a command never sent', () => {
  it('still rewrites the waiting draft in place, and the server gets the last text once', async () => {
    const world = await setup();
    world.folder.files.set(NEW, '---\ntitle: Trip report\njd_category: "12"\n---\nFirst text\n');
    await world.run([NEW]);
    edited(world.folder, NEW, (text) => text.replace('First text', 'Second text'));
    await world.run([NEW]);
    expect(await world.store.listOutbox()).toHaveLength(1);
    await world.sync();
    const [server] = [...world.platform.pages.values()];
    expect(server).toMatchObject({ version: 1, bodyMd: 'Second text\n' });
    expect(parseFile(world.folder.files.get(NEW) ?? '')?.bodyMd).toBe('Second text\n');
  });
});
