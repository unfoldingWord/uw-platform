import { SYNC_PROTOCOL, encodeSyncCursor } from '@uw/contracts';
import { emptyMeta, type ReplicaMeta } from '../store.ts';
import { idOf, page, pageEdit, personId, replicaId } from './rows.ts';
import { accepted, fakeServer, type Answer, type Call } from './server.ts';

type Person = { readonly id: string; readonly name: string };

export const ownerCursor = encodeSyncCursor({ tx: '100', seq: '1', boot: null });
export const alice: Person = { id: personId, name: 'Alice' };
export const bob: Person = { id: idOf(0x77), name: 'Bob' };
export const shared = page(1, { version: 3, title: 'Plan', bodyMd: 'Shared' });
export const aliceEdit = pageEdit(shared, 'Alice wrote this');

export const aliceMeta: ReplicaMeta = {
  ...emptyMeta,
  replicaId,
  cursor: ownerCursor,
  person: { ...alice },
  held: ['10-19'],
};

function registeredAs(person: Person): Answer {
  return {
    status: 200,
    json: {
      status: 'accepted',
      protocol: SYNC_PROTOCOL,
      replicaId: idOf(0x99),
      cursor: ownerCursor,
      person,
      maxOfflineDays: 30,
      cacheDays: 7,
    },
  };
}

const pulledShared: Answer = {
  status: 200,
  json: {
    status: 'ok',
    protocol: SYNC_PROTOCOL,
    cursor: ownerCursor,
    areas: ['10-19'],
    purge: [],
    upserts: { pages: [shared] },
    deletes: [],
    more: false,
    syncedAt: '2026-12-08T09:59:00.000Z',
    maxOfflineDays: 30,
    cacheDays: 7,
    holds: [],
  },
};

function requestIdOf(body: unknown): string {
  return typeof body === 'object' && body !== null && 'requestId' in body
    ? String(body.requestId)
    : '';
}

export function signedInAs(person: Person): { fetch: typeof fetch; calls: Call[] } {
  return fakeServer((path, body) => {
    if (path === '/api/sync/replicas') return registeredAs(person);
    if (path === '/api/sync/pull') return pulledShared;
    return accepted(requestIdOf(body));
  });
}

export function commandsIn(calls: readonly Call[]): Call[] {
  return calls.filter((call) => call.path.startsWith('/api/pages/commands'));
}
