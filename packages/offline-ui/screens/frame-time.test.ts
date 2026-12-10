import { describe, expect, it } from 'vitest';
import { memoryStore } from '@uw/sync-client/memory-store';
import { emptyMeta, type ReplicaStore } from '@uw/sync-client/store';
import { entry, idOf, page, pageComment, personId, replicaId } from '@uw/sync-client/testing/rows';
import type { OfflineConfig } from '../offline-config.ts';
import { documentOf } from '../testing/checks.ts';
import { renderOffline } from './render.tsx';

const now = new Date('2026-12-08T10:00:00.000Z');
const config: OfflineConfig = {
  appCssPath: '/assets/app-0123456789ab.css',
  islandsPath: '/assets/islands-0123456789ab.js',
  wordmarkPath: '/assets/w.png',
  markPath: '/assets/m.png',
  offline: true,
};

async function seeded(): Promise<ReplicaStore> {
  const store = memoryStore();
  await store.putMeta({
    ...emptyMeta,
    replicaId,
    cursor: 'c',
    person: { id: personId, name: 'Ana Ruiz' },
    held: ['10-19'],
    lastSyncedAt: '2026-12-08T09:00:00.000Z',
  });
  await store.putRows('pages', [page(1, { title: 'Field guide' })]);
  await store.putRows('page_comments', [pageComment(10, idOf(1))]);
  return store;
}

async function shown(path: string, store: ReplicaStore, timeZone?: string): Promise<Document> {
  const html = await renderOffline(new URL(`https://uw.example${path}`), {
    store,
    now,
    config,
    ...(timeZone === undefined ? {} : { timeZone }),
  });
  return documentOf(html);
}

function text(document: Document): string {
  return (document.body.textContent ?? '').replace(/\s+/g, ' ');
}

function roles(document: Document): string[] {
  const row = document.querySelector('button[popovertarget="account-menu"] .text-side-text-3');
  const menu = document.querySelector('#account-menu p:last-of-type');
  return [row?.textContent ?? '', menu?.textContent ?? ''];
}

describe('OF the account card of the copy says what the status line says', () => {
  it('words the copy served offline with the status words, never a fixed line', async () => {
    const document = await shown('/', await seeded());
    expect(roles(document)).toEqual([
      'Offline. Nothing waits to be sent.',
      'Offline. Nothing waits to be sent.',
    ]);
    expect(text(document)).not.toContain('Working offline');
  });

  it('counts what waits to be sent, as the status line does', async () => {
    const store = await seeded();
    await store.putOutbox(entry(1));
    const document = await shown('/', store);
    expect(roles(document)[0]).toBe('Offline with 1 change waiting');
  });

  it('words the status a host gives it', async () => {
    const html = await renderOffline(new URL('https://uw.example/'), {
      store: await seeded(),
      now,
      config,
      timeZone: 'UTC',
      status: { kind: 'up_to_date', at: '2026-12-08T09:59:00.000Z' },
    });
    expect(roles(documentOf(html))[0]).toBe('Up to date as of 9:59 AM');
  });
});

describe('OF the copy shows its times in local time', () => {
  it('shows when a page was updated in the time zone of this device', async () => {
    const document = await shown(`/pages/${idOf(1)}`, await seeded(), 'America/New_York');
    expect(text(document)).toContain('4:00 AM');
    expect(text(document)).not.toContain('UTC');
  });

  it('shows when a change was recorded in the time zone of this device', async () => {
    const store = await seeded();
    await store.putOutbox(entry(1));
    const document = await shown('/offline/reconnect', store, 'America/New_York');
    expect(text(document)).toContain('Recorded 4:00 AM');
    expect(text(document)).not.toContain('UTC');
  });
});
