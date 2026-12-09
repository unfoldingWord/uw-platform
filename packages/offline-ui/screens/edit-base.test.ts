import { describe, expect, it } from 'vitest';
import { memoryStore } from '@uw/sync-client/memory-store';
import { emptyMeta, type ReplicaStore } from '@uw/sync-client/store';
import { collection, page, replicaId, task } from '@uw/sync-client/testing/rows';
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

async function heldStore(): Promise<ReplicaStore> {
  const store = memoryStore();
  await store.putMeta({ ...emptyMeta, replicaId, cursor: 'c', held: ['10-19'] });
  await store.putRows('collections', [
    { ...collection(0x500), key: 'tasks', rowSource: 'tasks', pageType: null },
  ]);
  return store;
}

async function seenOn(store: ReplicaStore, path: string): Promise<unknown> {
  const html = await renderOffline(new URL(`https://uw.example${path}`), { store, now, config });
  const field = documentOf(html).querySelector('form[data-offline-command] input[name="base"]');
  return JSON.parse(field?.getAttribute('value') ?? 'null');
}

describe('OF an offline edit form carries what the person saw when it opened', () => {
  it('puts the page version, title and body it showed into the page edit form', async () => {
    const store = await heldStore();
    const shown = page(1, { version: 2, title: 'Plan', bodyMd: 'One\n\nTwo' });
    await store.putRows('pages', [shown]);
    expect(await seenOn(store, `/pages/${shown.id}/edit`)).toEqual({
      version: 2,
      title: 'Plan',
      bodyMd: 'One\n\nTwo',
    });
  });

  it('puts each task value it showed into the task edit form, and offers no withheld field', async () => {
    const store = await heldStore();
    const shown = task(2, { status: 'review', due: null, description: undefined });
    await store.putRows('tasks', [shown]);
    const path = `/collections/tasks/rows/${shown.id}`;
    expect(await seenOn(store, path)).toEqual({ title: 'Task 2', status: 'review', due: null });
    const html = await renderOffline(new URL(`https://uw.example${path}`), { store, now, config });
    const form = documentOf(html).querySelector('form[data-offline-command="set_property"]');
    expect(form?.querySelector('[name="description"]')).toBeNull();
  });
});
