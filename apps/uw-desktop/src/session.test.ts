import { describe, expect, it } from 'vitest';
import type { SyncReport } from '@uw/sync-client/engine';
import { memoryStore } from '@uw/sync-client/memory-store';
import type { SyncLoop } from '@uw/offline-ui/sync-loop';
import { desktopActions } from './session.ts';
import { fakeBridge } from './testing/fake-bridge.ts';

const base: SyncReport = {
  outcome: 'synced',
  reason: null,
  rounds: 1,
  erased: false,
  sent: 0,
  held: 0,
  waiting: 0,
  syncedAt: null,
};

function loopAnswering(report: SyncReport): SyncLoop {
  return {
    run: async () => report,
    afterNavigation: async () => report,
    hold: async (work) => work(),
    state: () => ({ syncing: false, report }),
  };
}

async function syncWords(outcome: SyncReport['outcome']): Promise<string> {
  const actions = desktopActions({
    bridge: fakeBridge(() => 'network'),
    store: memoryStore(),
    loop: loopAnswering({ ...base, outcome }),
    fetch: async () => new Response(null),
    uuid: () => '00000000-0000-4000-8000-000000000001',
    now: () => new Date('2026-12-08T10:00:00.000Z'),
    memory: { quietUntil: 0, signInFailed: false },
    here: () => new URL('http://tauri.localhost/'),
  });
  const sync = actions.get('/desktop/sync');
  if (sync === undefined) throw new Error('no sync action');
  return (await sync(new Map())).text;
}

describe('sync now says how the sync ended', () => {
  it.each([
    ['synced', 'Synced.'],
    ['offline', 'This needs a connection. Try again when you are back online.'],
    ['signed_out', 'Sign in again to sync this copy.'],
    ['refused', 'This copy did not sync. The status line says why.'],
  ] as const)('after %s', async (outcome, words) => {
    expect(await syncWords(outcome)).toBe(words);
  });
});
