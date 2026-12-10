import { describe, expect, it } from 'vitest';
import {
  pageTypeRegistry,
  SYNC_PROTOCOL,
  principalSchema,
  syncRowsSchema,
  syncTableSchema,
  type Principal,
} from '@uw/contracts';
import { serviceTokenPrincipal } from '@uw/core/principal';
import type { Database } from '@uw/db/client';
import * as schema from '@uw/db/schema';
import { syncManifest } from '@uw/db/sync-manifest';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import {
  caller,
  flagOn,
  pageIn,
  personWith,
  registered,
  syncAt,
  syncUntilDone,
  viewed,
} from '../testing/sync-world.ts';
import { syncSources } from './sources/registry.ts';

const replicaId = '5a000000-0000-4000-8000-000000000001';
const requestId = '5a000000-0000-4000-8000-0000000000f1';
const holdId = '5a000000-0000-4000-8000-0000000000f2';

function deviceAgentOf(person: Principal): Principal {
  return principalSchema.parse({
    identity: `agent:${person.personId ?? ''}/laptop`,
    kind: 'agent',
    personId: person.personId,
    email: null,
    grants: person.grants,
    interactive: true,
  });
}

const everyRoute = [
  ['GET', '/replicas', undefined],
  ['POST', '/replicas', { protocol: SYNC_PROTOCOL, platform: 'browser', label: 'Laptop' }],
  ['POST', '/pull', { protocol: SYNC_PROTOCOL, replicaId, cursor: 'x', held: [] }],
  ['POST', '/commands/revoke_replica', { command: 'revoke_replica', requestId, replicaId }],
  [
    'POST',
    '/commands/request_replica_hold',
    { command: 'request_replica_hold', requestId, replicaId, area: '60-69', reason: 'Trip' },
  ],
  [
    'POST',
    '/commands/grant_replica_hold',
    { command: 'grant_replica_hold', requestId, holdId, expiresAt: '2026-12-20T00:00:00.000Z' },
  ],
  [
    'POST',
    '/commands/decline_replica_hold',
    { command: 'decline_replica_hold', requestId, holdId },
  ],
  ['POST', '/commands/revoke_replica_hold', { command: 'revoke_replica_hold', requestId, holdId }],
] as const;

async function answersEveryRoute(
  db: Database,
  actor: Principal,
  env: Readonly<Record<string, string>>,
  expected: { readonly status: number; readonly reason: string },
): Promise<void> {
  const call = caller(db, actor, env);
  for (const [method, path, body] of everyRoute) {
    expect(await call(method, path, body)).toEqual({
      status: expected.status,
      body: { status: 'error', reason: expected.reason },
    });
  }
}

async function flagOffAnswersNotWired(db: Database): Promise<void> {
  const ana = await personWith(db, 'ana', [{ role: 'admin', area: null }]);
  const notWired = { status: 404, reason: 'not_wired' };
  await answersEveryRoute(db, ana, {}, notWired);
  await answersEveryRoute(db, ana, { OFFLINE_SYNC: 'off' }, notWired);
  await answersEveryRoute(db, ana, { OFFLINE_SYNC: 'On' }, notWired);
}

async function agentsAreRefused(db: Database): Promise<void> {
  const ana = await personWith(db, 'ana', [{ role: 'admin', area: null }]);
  const refused = { status: 403, reason: 'not_permitted' };
  await answersEveryRoute(db, deviceAgentOf(ana), { OFFLINE_SYNC: 'on' }, refused);
  await answersEveryRoute(db, serviceTokenPrincipal('svc-sync'), { OFFLINE_SYNC: 'on' }, refused);
}

async function registersListsAndRevokes(db: Database): Promise<void> {
  const ana = await personWith(db, 'ana', []);
  const ben = await personWith(db, 'ben', []);
  const anaCall = caller(db, ana);
  const made = await anaCall('POST', '/replicas', {
    protocol: SYNC_PROTOCOL,
    platform: 'browser',
    label: 'Work laptop',
  });
  expect(made.status).toBe(200);
  expect(made.body).toMatchObject({
    status: 'accepted',
    protocol: SYNC_PROTOCOL,
    person: { id: ana.personId },
    maxOfflineDays: 30,
    cacheDays: 7,
  });
  const id = String(made.body['replicaId']);
  const listed = await anaCall('GET', '/replicas');
  expect(listed.body).toEqual({
    replicas: [
      {
        id,
        platform: 'browser',
        label: 'Work laptop',
        createdAt: '2026-12-08T12:00:00.000Z',
        lastPulledAt: null,
        sealedAt: null,
        revokedAt: null,
        areas: [],
      },
    ],
  });
  expect((await caller(db, ben)('GET', '/replicas')).body).toEqual({ replicas: [] });
  const revoke = { command: 'revoke_replica', requestId, replicaId: id };
  expect(await caller(db, ben)('POST', '/commands/revoke_replica', revoke)).toEqual({
    status: 403,
    body: { status: 'error', requestId, reason: 'not_permitted' },
  });
  expect(await anaCall('POST', '/commands/revoke_replica', revoke)).toEqual({
    status: 200,
    body: { status: 'accepted', requestId },
  });
  const after = (await anaCall('GET', '/replicas')).body['replicas'] as Record<string, unknown>[];
  expect(after[0]?.['revokedAt']).toBe('2026-12-08T12:00:00.000Z');
}

async function orgAdminRevokesAnyone(db: Database): Promise<void> {
  const ana = await personWith(db, 'ana', []);
  const boss = await personWith(db, 'boss', [{ role: 'admin', area: null }]);
  const { replicaId: id } = await registered(caller(db, ana));
  const revoke = { command: 'revoke_replica', requestId, replicaId: id };
  expect((await caller(db, boss)('POST', '/commands/revoke_replica', revoke)).body).toEqual({
    status: 'accepted',
    requestId,
  });
  expect((await caller(db, boss)('GET', '/replicas')).body).toEqual({ replicas: [] });
}

async function registersAfterRevocationOnlyFromAFreshSession(db: Database): Promise<void> {
  const ana = await personWith(db, 'ana', []);
  const ben = await personWith(db, 'ben', []);
  const call = caller(db, ana);
  const minute = (n: number) => new Date(syncAt.getTime() + n * 60_000);
  const { replicaId: id } = await registered(call);
  const revoke = { command: 'revoke_replica', requestId, replicaId: id };
  expect((await call('POST', '/commands/revoke_replica', revoke, minute(1))).status).toBe(200);
  const laptop = { protocol: SYNC_PROTOCOL, platform: 'browser', label: 'Laptop' };
  const stale = { status: 401, body: { status: 'error', reason: 'unauthenticated' } };
  expect(await call('POST', '/replicas', laptop, minute(2), syncAt)).toEqual(stale);
  expect(await call('POST', '/replicas', laptop, minute(2), null)).toEqual(stale);
  const claims = btoa(JSON.stringify({ iat: Math.floor(minute(5).getTime() / 1000) }));
  const forged = { 'cf-access-jwt-assertion': `e30.${claims}.` };
  const forger = caller(db, ana, flagOn, true, forged);
  expect(await forger('POST', '/replicas', laptop, minute(2), null)).toEqual(stale);
  expect(await call('POST', '/replicas', { ...laptop, restart: true }, minute(2))).toEqual({
    status: 400,
    body: { status: 'error', reason: 'malformed_command' },
  });
  expect((await caller(db, ben)('POST', '/replicas', laptop, minute(2), syncAt)).status).toBe(200);
  expect((await call('POST', '/replicas', laptop, minute(3), minute(2))).status).toBe(200);
}

async function refusesMalformedBodies(db: Database): Promise<void> {
  const ana = await personWith(db, 'ana', []);
  const call = caller(db, ana);
  const malformed = { status: 400, body: { status: 'error', reason: 'malformed_command' } };
  const bare = { protocol: SYNC_PROTOCOL, label: 'Mac' };
  expect(await call('POST', '/replicas', { ...bare, platform: 'browser', label: ' ' })).toEqual(
    malformed,
  );
  expect(await call('POST', '/replicas', { ...bare, platform: 'phone' })).toEqual(malformed);
  expect(await call('POST', '/replicas', { platform: 'desktop', label: 'Mac' })).toEqual(malformed);
  expect((await call('POST', '/replicas', { ...bare, platform: 'desktop' })).status).toBe(200);
  const later = { ...bare, protocol: SYNC_PROTOCOL + 1, platform: 'desktop' };
  expect(await call('POST', '/replicas', later)).toEqual(malformed);
  const { replicaId: id, cursor } = await registered(call);
  const pulling = { protocol: SYNC_PROTOCOL, replicaId: id, held: [] };
  expect(await call('POST', '/pull', { ...pulling, protocol: SYNC_PROTOCOL + 1, cursor })).toEqual(
    malformed,
  );
  expect(await call('POST', '/pull', { ...pulling, cursor: 'junk' })).toEqual(malformed);
}

async function neverTableIsRefused(db: Database): Promise<void> {
  const ana = await personWith(db, 'ana', [{ role: 'admin', area: null }]);
  const call = caller(db, ana);
  const { replicaId: id, cursor } = await registered(call);
  const asking = {
    protocol: SYNC_PROTOCOL,
    replicaId: id,
    cursor,
    held: [],
    tables: ['credentials'],
  };
  expect((await call('POST', '/pull', asking)).body).toEqual({
    status: 'error',
    reason: 'malformed_command',
  });
  for (const other of [deviceAgentOf(ana), serviceTokenPrincipal('svc-sync')]) {
    expect((await caller(db, other)('POST', '/pull', asking)).body).toEqual({
      status: 'error',
      reason: 'not_permitted',
    });
  }
  await viewed(db, ana, await pageIn(db, '80-89', 'Held'));
  const synced = await syncUntilDone(call, id, { cursor, held: [] });
  for (const table of synced.rows.keys()) expect(syncTableSchema.options).toContain(table);
}

describe('OF-2 a request for a never table through the sync path is refused for every principal', () => {
  it('holds in the source registry exactly the sync tables, each with its declared eligibility', () => {
    const manifest = new Map(
      syncManifest(schema, pageTypeRegistry).tables.map((entry) => [
        entry.table,
        entry.eligibility,
      ]),
    );
    expect([...syncSources.keys()].sort()).toEqual([...syncTableSchema.options].sort());
    for (const [table, source] of syncSources) {
      expect(source.table).toBe(table);
      expect(source.eligibility).toBe(manifest.get(table));
    }
  });

  it('refuses rows of a table outside the sync tables in a reply', () => {
    expect(syncRowsSchema.safeParse({ page_versions: [] }).success).toBe(false);
    expect(syncRowsSchema.safeParse({ credentials: [] }).success).toBe(false);
  });
});

describe.skipIf(!testServer)('the sync routes', () => {
  it('OF-2 a pull naming a never table is refused, and a reply carries only sync tables', () =>
    withAppDatabase(neverTableIsRefused));

  it('OF-10 the flag off answers not_wired on every route', () =>
    withAppDatabase(flagOffAnswersNotWired));

  it('OF-9 an agent or service-token principal is refused on every route', () =>
    withAppDatabase(agentsAreRefused));

  it('registers a replica, lists only the caller’s own, and revokes only the caller’s own', () =>
    withAppDatabase(registersListsAndRevokes));

  it('OF-7 refuses to register a copy from a session that began before one of the person’s copies was revoked', () =>
    withAppDatabase(registersAfterRevocationOnlyFromAFreshSession));

  it('lets an org admin revoke anyone’s replica', () => withAppDatabase(orgAdminRevokesAnyone));

  it('registers a desktop, refuses a blank label, an unknown platform, a missing or other protocol and a junk cursor', () =>
    withAppDatabase(refusesMalformedBodies));
});
