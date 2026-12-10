import { SYNC_PROTOCOL, encodeSyncCursor } from '@uw/contracts';
import { emptyMeta, type ReplicaMeta } from '@uw/sync-client/store';
import { personId, replicaId } from '@uw/sync-client/testing/rows';
import type { PlatformRequest } from '../bridge.ts';
import type { FakeAnswer } from './fake-bridge.ts';

const cursor = encodeSyncCursor({ tx: '100', seq: '1', boot: null });

export const syncedMeta: ReplicaMeta = {
  ...emptyMeta,
  replicaId,
  cursor,
  person: { id: personId, name: 'Ana Ruiz' },
  held: ['10-19'],
  lastSyncedAt: '2026-12-08T09:00:00.000Z',
};

export function registeredAs(protocol: number, change: Record<string, unknown> = {}): FakeAnswer {
  return { status: 200, json: { ...registration, protocol, ...change } };
}

const registration = {
  status: 'accepted',
  protocol: SYNC_PROTOCOL,
  replicaId,
  cursor,
  person: { id: personId, name: 'Ana Ruiz' },
  maxOfflineDays: 30,
  cacheDays: 7,
};

const registered: FakeAnswer = registeredAs(SYNC_PROTOCOL);

export function pulled(change: Record<string, unknown> = {}): FakeAnswer {
  return {
    status: 200,
    json: {
      status: 'ok',
      protocol: SYNC_PROTOCOL,
      cursor,
      areas: ['10-19'],
      purge: [],
      upserts: {},
      deletes: [],
      more: false,
      syncedAt: '2026-12-08T09:59:00.000Z',
      maxOfflineDays: 30,
      cacheDays: 7,
      holds: [],
      ...change,
    },
  };
}

export function platform(pull: FakeAnswer = pulled(), register: FakeAnswer = registered) {
  return (request: PlatformRequest): FakeAnswer => {
    if (request.path === '/api/sync/replicas') return register;
    if (request.path === '/api/sync/pull') return pull;
    return { status: 200, json: { status: 'accepted', requestId: 'r' } };
  };
}

export function bodyOf(request: PlatformRequest | undefined): unknown {
  return request?.body === undefined ? null : JSON.parse(request.body);
}
