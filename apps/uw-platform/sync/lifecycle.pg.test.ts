import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { principalSchema, type Principal } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { pageViews } from '@uw/db/schema';
import { syncOnce, type SyncReport } from '@uw/sync-client/engine';
import { memoryStore } from '@uw/sync-client/memory-store';
import type { ReplicaStore } from '@uw/sync-client/store';
import type { AppEnv } from '../deps.ts';
import { nameCategory } from '../pages/categories.ts';
import { collectionsAt } from '../testing/collections.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import {
  caller,
  flagOn,
  pageIn,
  personWith,
  verifiedSession,
  settled,
  syncAt,
  viewed,
} from '../testing/sync-world.ts';
import { sealReplica } from './replicas.ts';
import { syncRoutes } from './routes.ts';

type Paths = string[];

type Visit = { readonly at: Date; readonly session: Date | null };

function browserOf(db: Database, actor: Principal, paths: Paths, visit: Visit): typeof fetch {
  const app = new Hono<AppEnv>();
  app.use(async (c, next) => {
    c.set('database', { db, ping: async () => undefined, release: async () => undefined });
    c.set('principal', actor);
    c.set('access', verifiedSession(actor, visit.session));
    c.set('now', visit.at);
    c.set('traceId', randomUUID());
    c.set('outcome', null);
    await next();
  });
  app.route('/api/sync', syncRoutes());
  const send = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = typeof input === 'string' ? input : input.toString();
    paths.push(path);
    await settled(db);
    return app.request(path, init, flagOn);
  };
  return send as typeof fetch;
}

function syncAs(
  db: Database,
  actor: Principal,
  store: ReplicaStore,
  at = syncAt,
  session: Date | null = syncAt,
): Promise<{ report: SyncReport; paths: Paths }> {
  const paths: Paths = [];
  const fetch = browserOf(db, actor, paths, { at, session });
  return syncOnce({ fetch, store, now: () => at, platform: 'browser', label: 'Laptop' }).then(
    (report) => ({
      report,
      paths,
    }),
  );
}

const minute = (n: number) => new Date(syncAt.getTime() + n * 60_000);

function without(actor: Principal, area: string): Principal {
  return principalSchema.parse({
    ...actor,
    grants: actor.grants.filter((grant) => grant.scopeArea !== area),
  });
}

async function named(db: Database, admin: Principal, category: string): Promise<void> {
  const command = {
    command: 'name_category',
    requestId: randomUUID(),
    category,
    name: `Category ${category}`,
  } as const;
  expect(await nameCategory(db, admin, command, collectionsAt)).toEqual({ ok: true });
}

async function readerWithCopy(db: Database) {
  const admin = await personWith(db, 'boss', [{ role: 'admin', area: null }]);
  const reader = await personWith(db, 'ana', [
    { role: 'viewer', area: '10-19' },
    { role: 'viewer', area: '00-09' },
  ]);
  await named(db, admin, '11');
  const pageId = await pageIn(db, '10-19', 'Field guide');
  await viewed(db, reader, pageId);
  const store = memoryStore();
  expect((await syncAs(db, reader, store)).report.outcome).toBe('synced');
  return { admin, reader, pageId, store };
}

async function revokedGrantsPurgeEverything(db: Database): Promise<void> {
  const { reader, pageId, store } = await readerWithCopy(db);
  expect(await store.getRow('pages', pageId)).not.toBeNull();
  expect((await store.listRows('jd_categories')).map((row) => row.code)).toContain('11');
  expect((await store.listRows('people')).map((row) => row.id)).toContain(reader.personId);
  const lost = without(without(reader, '10-19'), '00-09');
  expect((await syncAs(db, lost, store)).report.outcome).toBe('synced');
  expect(await store.getRow('pages', pageId)).toBeNull();
  expect((await store.listRows('jd_categories')).map((row) => row.code)).not.toContain('11');
  expect(await store.listRows('people')).toEqual([]);
  expect((await syncAs(db, lost, store)).report.outcome).toBe('synced');
  expect(await store.listRows('people')).toEqual([]);
}

async function anotherPersonGetsNoneOfTheCopy(db: Database): Promise<void> {
  const { pageId, store } = await readerWithCopy(db);
  const ben = await personWith(db, 'ben', [{ role: 'viewer', area: '20-29' }]);
  const { report, paths } = await syncAs(db, ben, store);
  expect(paths.slice(0, 2)).toEqual(['/api/sync/pull', '/api/sync/replicas']);
  expect(report).toMatchObject({ outcome: 'synced', erased: true });
  expect(await store.getRow('pages', pageId)).toBeNull();
  expect((await store.getMeta())?.person?.id).toBe(ben.personId);
}

async function revokedLaptopStopsAndPhoneCarriesOn(db: Database): Promise<void> {
  const { reader, pageId, store: laptop } = await readerWithCopy(db);
  const phone = memoryStore();
  expect((await syncAs(db, reader, phone, minute(1))).report.outcome).toBe('synced');
  const replicaId = (await laptop.getMeta())?.replicaId;
  const revoke = { command: 'revoke_replica', requestId: randomUUID(), replicaId };
  const revoked = await caller(db, reader)('POST', '/commands/revoke_replica', revoke, minute(2));
  expect(revoked.status).toBe(200);
  expect((await syncAs(db, reader, phone, minute(3))).report.outcome).toBe('synced');
  const first = await syncAs(db, reader, laptop, minute(3));
  expect(first.paths).toEqual(['/api/sync/pull']);
  expect(first.report.outcome).toBe('revoked');
  expect(await laptop.getRow('pages', pageId)).toBeNull();
  const later = await syncAs(db, reader, laptop, minute(4), minute(4));
  expect(later.paths).toEqual([]);
  expect(later.report.outcome).toBe('revoked');
  await sealReplica(db, String((await phone.getMeta())?.replicaId), minute(5));
  const sealed = await syncAs(db, reader, phone, minute(5));
  expect(sealed.paths).toEqual(['/api/sync/pull', '/api/sync/replicas']);
  expect(sealed.report.outcome).toBe('signed_out');
  expect((await phone.getMeta())?.revoked).toBe(false);
  expect((await syncAs(db, reader, phone, minute(6), minute(6))).report.outcome).toBe('synced');
  expect(await phone.getRow('pages', pageId)).not.toBeNull();
}

async function revokedCopyNeedsAFreshSignIn(db: Database): Promise<void> {
  const { reader, pageId, store: laptop } = await readerWithCopy(db);
  const replicaId = (await laptop.getMeta())?.replicaId;
  const revoke = { command: 'revoke_replica', requestId: randomUUID(), replicaId };
  await caller(db, reader)('POST', '/commands/revoke_replica', revoke, minute(1));
  expect((await syncAs(db, reader, laptop, minute(2))).report.outcome).toBe('revoked');
  await laptop.erase();
  const cleared = await syncAs(db, reader, laptop, minute(3));
  expect(cleared.report.outcome).toBe('signed_out');
  expect(await laptop.getRow('pages', pageId)).toBeNull();
  const tokenless = await syncAs(db, reader, memoryStore(), minute(3), null);
  expect(tokenless.report.outcome).toBe('signed_out');
  const again = await syncAs(db, reader, laptop, minute(4), minute(4));
  expect(again.report.outcome).toBe('synced');
  expect(await laptop.getRow('pages', pageId)).not.toBeNull();
}

async function lapsedInterestKeepsTheDirectory(db: Database): Promise<void> {
  const { reader, store } = await readerWithCopy(db);
  const directoryPage = await pageIn(db, '00-09', 'Who is who');
  await viewed(db, reader, directoryPage);
  await syncAs(db, reader, store, minute(1));
  expect((await store.getMeta())?.held).toEqual(['00-09', '10-19']);
  const people = (await store.listRows('people')).length;
  expect(people).toBeGreaterThan(0);
  await db.delete(pageViews).where(eq(pageViews.pageId, directoryPage));
  await syncAs(db, reader, store, minute(2));
  await syncAs(db, reader, store, minute(3));
  expect((await store.getMeta())?.held).toEqual(['10-19']);
  expect(await store.listRows('people')).toHaveLength(people);
  expect((await store.listRows('jd_categories')).map((row) => row.code)).toContain('11');
}

describe.skipIf(!testServer)(
  'a browser copy over its lifetime, against the real sync routes',
  () => {
    it('OF-4 purges pages, categories and the person directory once the grants to them are revoked', () =>
      withAppDatabase(revokedGrantsPurgeEverything));

    it('OF-11 erases one person’s copy before another person signed in on the same browser gets theirs', () =>
      withAppDatabase(anotherPersonGetsNoneOfTheCopy));

    it('OF-4 keeps the person directory when interest in its area lapses but the grant stays', () =>
      withAppDatabase(lapsedInterestKeepsTheDirectory));

    it('OF-7 stops a revoked copy for good while the person’s other copy keeps syncing', () =>
      withAppDatabase(revokedLaptopStopsAndPhoneCarriesOn));

    it('OF-7 lets a revoked browser start a new copy only from a session that began after the revocation', () =>
      withAppDatabase(revokedCopyNeedsAFreshSignIn));
  },
);
