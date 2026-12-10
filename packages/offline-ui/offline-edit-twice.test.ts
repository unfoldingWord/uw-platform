import { describe, expect, it } from 'vitest';
import { memoryStore } from '@uw/sync-client/memory-store';
import { replay } from '@uw/sync-client/outbox';
import { emptyMeta, type ReplicaStore } from '@uw/sync-client/store';
import { idOf, page, replicaId } from '@uw/sync-client/testing/rows';
import { pagesPlatform, type PagesPlatform } from '@uw/sync-client/testing/pages-platform';
import { fakeServer } from '@uw/sync-client/testing/server';
import type { OfflineConfig } from './offline-config.ts';
import { QUEUED_TEXT, submitOffline } from './offline-submit.ts';
import { renderOffline } from './screens/render.tsx';
import { documentOf } from './testing/checks.ts';

const now = new Date('2026-12-08T10:00:00.000Z');
const config: OfflineConfig = {
  appCssPath: '/assets/app-0123456789ab.css',
  islandsPath: '/assets/islands-0123456789ab.js',
  wordmarkPath: '/assets/w.png',
  markPath: '/assets/m.png',
  offline: true,
};
const row = page(1, { title: 'Plan', bodyMd: 'Server text' });

type World = {
  readonly store: ReplicaStore;
  readonly platform: PagesPlatform;
  readonly edit: (bodyMd: string) => Promise<string | null>;
  readonly form: () => Promise<Map<string, string>>;
  readonly send: (fields: Map<string, string>, bodyMd: string) => Promise<string | null>;
  readonly sync: () => ReturnType<typeof replay>;
};

async function rendered(store: ReplicaStore, path: string): Promise<Document> {
  return documentOf(
    await renderOffline(new URL(`https://uw.example${path}`), { store, now, config }),
  );
}

function formFields(document: Document): Map<string, string> {
  const form = document.querySelector('form[data-offline-command="update_page"]');
  const fields = new Map<string, string>();
  for (const input of form?.querySelectorAll('input[name], textarea[name]') ?? []) {
    const value = input.tagName === 'TEXTAREA' ? input.textContent : input.getAttribute('value');
    fields.set(input.getAttribute('name') ?? '', value ?? '');
  }
  return fields;
}

async function worldOf(): Promise<World> {
  const store = memoryStore();
  await store.putMeta({ ...emptyMeta, replicaId, cursor: 'c', held: ['10-19'] });
  await store.putRows('pages', [row]);
  const platform = pagesPlatform(row);
  let ids = 0x4000;
  const deps = { uuid: () => idOf(++ids), now: () => now };
  const form = async () => formFields(await rendered(store, `/pages/${row.id}/edit`));
  const send = (fields: Map<string, string>, bodyMd: string) => {
    const changed = new Map(fields).set('bodyMd', bodyMd);
    const submit = { command: 'update_page', endpoint: '/api/pages/commands', fields: changed };
    return submitOffline(submit, store, deps);
  };
  const edit = async (bodyMd: string) => send(await form(), bodyMd);
  const sync = () =>
    replay({ fetch: fakeServer(platform.route).fetch, store, refresh: async () => undefined });
  return { store, platform, edit, form, send, sync };
}

function bodyText(document: Document): string {
  return document.querySelector('[data-page-body]')?.textContent?.trim() ?? '';
}

function editText(document: Document): string {
  return formFields(document).get('bodyMd') ?? '';
}

describe('macOS report 1: a second offline edit keeps the first', () => {
  it('shows the waiting text on the page and in its edit form', async () => {
    const world = await worldOf();
    expect(await world.edit('First')).toBe(QUEUED_TEXT);
    expect(bodyText(await rendered(world.store, `/pages/${row.id}`))).toBe('First');
    expect(editText(await rendered(world.store, `/pages/${row.id}/edit`))).toBe('First');
  });

  it('says on the page that the text shown waits to be sent', async () => {
    const world = await worldOf();
    await world.edit('First');
    const document = await rendered(world.store, `/pages/${row.id}`);
    expect(document.body.textContent).toContain('Your change is saved on this device');
  });
});

describe('macOS report 1: two offline edits reach the platform as the second text', () => {
  it('keeps one waiting entry for two edits, and sends the second text on one reconnect with no conflict', async () => {
    const world = await worldOf();
    await world.edit('First');
    await world.edit('First, then second');
    expect(await world.store.listOutbox()).toHaveLength(1);
    expect(bodyText(await rendered(world.store, `/pages/${row.id}`))).toBe('First, then second');
    expect(await world.sync()).toMatchObject({ sent: 1, held: 0, stopped: null });
    expect(world.platform.pages.get(row.id)).toMatchObject({ bodyMd: 'First, then second' });
  });

  it('keeps both edits when a failed sync came between them, with no conflict on reconnect', async () => {
    const world = await worldOf();
    await world.edit('First');
    world.platform.down = true;
    await world.sync();
    await world.edit('First, then second');
    expect(editText(await rendered(world.store, `/pages/${row.id}/edit`))).toBe(
      'First, then second',
    );
    world.platform.down = false;
    expect(await world.sync()).toMatchObject({ sent: 2, held: 0, stopped: null });
    expect(world.platform.pages.get(row.id)).toMatchObject({
      version: 3,
      bodyMd: 'First, then second',
    });
  });

  it('starts the next edit from the sent text while the copy has not pulled it, with no conflict', async () => {
    const world = await worldOf();
    await world.edit('First');
    await world.sync();
    expect(bodyText(await rendered(world.store, `/pages/${row.id}`))).toBe('First');
    await world.edit('First, then second');
    expect(await world.sync()).toMatchObject({ sent: 1, held: 0, stopped: null });
    expect(world.platform.pages.get(row.id)).toMatchObject({
      version: 3,
      bodyMd: 'First, then second',
    });
  });
});

describe('an edit form opened before the page was edited offline', () => {
  it('is held for review on reconnect, and the first edit reaches the platform', async () => {
    const world = await worldOf();
    const older = await world.form();
    await world.edit('First');
    expect(await world.send(older, 'Server text plus another edit')).toBe(QUEUED_TEXT);
    expect(await world.sync()).toMatchObject({ sent: 1, held: 1 });
    expect(world.platform.pages.get(row.id)).toMatchObject({ version: 2, bodyMd: 'First' });
  });
});

describe('a page whose offline edit is held for review', () => {
  it('says the change was not sent and waits in Reconnect Review, not that it is sent later', async () => {
    const world = await worldOf();
    await world.edit('First');
    const [entry] = await world.store.listOutbox();
    await world.store.putOutbox({ ...entry!, state: 'held', held: { reason: 'stale_version' } });
    const text = (await rendered(world.store, `/pages/${row.id}`)).body.textContent ?? '';
    expect(text).toContain('Your change was not sent. It waits for you in Reconnect Review.');
    expect(text).not.toContain('It is sent when you are back online');
  });
});
