import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { SYNC_PROTOCOL, type PageType, type Principal } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { seedPage } from '@uw/db/test-seed';
import type { AccessIdentity } from '../auth/access.ts';
import type { AppEnv } from '../deps.ts';
import { recordView } from '../pages/recent.ts';
import { syncRoutes } from '../sync/routes.ts';
import { createTask } from '../tasks/store.ts';

export { personWith } from './collections.ts';

export const syncAt = new Date('2026-12-08T12:00:00.000Z');
export const flagOn = { OFFLINE_SYNC: 'on' } as const;

type Answer = { readonly status: number; readonly body: Record<string, unknown> };

export type SyncCall = (
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  at?: Date,
  session?: Date | null,
) => Promise<Answer>;

export function verifiedSession(actor: Principal, issuedAt: Date | null): AccessIdentity {
  return { kind: 'person', email: actor.email ?? 'nobody@example.org', issuedAt };
}

function appFor(db: Database, actor: Principal, at: Date, session: Date | null): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.use(async (c, next) => {
    c.set('database', { db, ping: async () => undefined, release: async () => undefined });
    c.set('principal', actor);
    c.set('access', verifiedSession(actor, session));
    c.set('now', at);
    c.set('traceId', randomUUID());
    c.set('outcome', null);
    await next();
  });
  app.route('/api/sync', syncRoutes());
  app.onError((error) => {
    throw error;
  });
  return app;
}

export async function settled(db: Database): Promise<void> {
  for (let tries = 0; tries < 100; tries += 1) {
    const [row] = await db.execute<{ done: boolean }>(sql`
      SELECT coalesce(
        (SELECT tx FROM sync_changes ORDER BY tx DESC LIMIT 1) < pg_snapshot_xmin(pg_current_snapshot()),
        TRUE) AS done`);
    if (row?.done === true) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

export function caller(
  db: Database,
  actor: Principal,
  env: Readonly<Record<string, string>> = flagOn,
  settle = true,
  extra: Readonly<Record<string, string>> = {},
): SyncCall {
  return async (method, path, body, at = syncAt, session = syncAt) => {
    if (settle && path === '/pull') await settled(db);
    const headers: Record<string, string> = {
      ...extra,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    };
    const init = {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    };
    const raw = await appFor(db, actor, at, session).request(`/api/sync${path}`, init, env);
    return { status: raw.status, body: (await raw.json()) as Record<string, unknown> };
  };
}

export async function pageIn(
  db: Database,
  jdArea: string,
  title: string,
  type: PageType = 'knowledge',
): Promise<string> {
  const id = randomUUID();
  await seedPage(db, {
    id,
    type,
    status: 'active',
    jdArea,
    bodyMd: `The body of ${title}.`,
    slug: `page-${id.slice(0, 8)}`,
    title,
  });
  return id;
}

export async function viewed(
  db: Database,
  actor: Principal,
  pageId: string,
  at: Date = syncAt,
): Promise<void> {
  await recordView(db, actor, pageId, at);
}

export async function taskIn(
  db: Database,
  actor: Principal,
  jdArea: string,
  title: string,
): Promise<string> {
  const taskId = randomUUID();
  const made = await createTask(
    db,
    actor,
    { taskId, jdArea, title, pageId: null, due: null },
    randomUUID(),
    syncAt,
  );
  if (!made.ok) throw new Error(`task refused: ${made.reason}`);
  return taskId;
}

export type Synced = {
  readonly cursor: string;
  readonly areas: readonly string[];
  readonly rows: ReadonlyMap<string, ReadonlyMap<string, Record<string, unknown>>>;
  readonly deletes: readonly string[];
  readonly purged: readonly string[];
  readonly rounds: number;
  readonly holds: readonly unknown[];
  readonly maxOfflineDays: number;
};

type Pulled = {
  readonly status: string;
  readonly cursor: string;
  readonly areas: string[];
  readonly purge: string[];
  readonly upserts: Record<string, Record<string, unknown>[]>;
  readonly deletes: { table: string; key: string }[];
  readonly more: boolean;
  readonly holds: unknown[];
  readonly maxOfflineDays: number;
};

function keyOf(row: Record<string, unknown>): string {
  return String(row['id'] ?? row['code']);
}

function absorb(rows: Map<string, Map<string, Record<string, unknown>>>, reply: Pulled): void {
  for (const [table, list] of Object.entries(reply.upserts)) {
    const held = rows.get(table) ?? new Map<string, Record<string, unknown>>();
    for (const row of list) held.set(keyOf(row), row);
    rows.set(table, held);
  }
  for (const gone of reply.deletes) rows.get(gone.table)?.delete(gone.key);
}

export async function syncUntilDone(
  call: SyncCall,
  replicaId: string,
  start: { readonly cursor: string; readonly held: readonly string[] },
  at: Date = syncAt,
): Promise<Synced> {
  const rows = new Map<string, Map<string, Record<string, unknown>>>();
  const deletes: string[] = [];
  const purged: string[] = [];
  let { cursor } = start;
  let areas = [...start.held];
  for (let rounds = 1; rounds <= 50; rounds += 1) {
    const asked = { protocol: SYNC_PROTOCOL, replicaId, cursor, held: areas };
    const sent = await call('POST', '/pull', asked, at);
    const reply = sent.body as Pulled;
    if (reply.status !== 'ok') throw new Error(`pull answered ${JSON.stringify(sent.body)}`);
    absorb(rows, reply);
    deletes.push(...reply.deletes.map((gone) => `${gone.table}:${gone.key}`));
    purged.push(...reply.purge);
    ({ cursor, areas } = reply);
    if (!reply.more) {
      const { holds, maxOfflineDays } = reply;
      return { cursor, areas, rows, deletes, purged, rounds, holds, maxOfflineDays };
    }
  }
  throw new Error('a sync did not finish in 50 rounds');
}

export async function registered(
  call: SyncCall,
  label = 'Laptop',
  platform: 'browser' | 'desktop' = 'browser',
): Promise<{ readonly replicaId: string; readonly cursor: string }> {
  const sent = await call('POST', '/replicas', { protocol: SYNC_PROTOCOL, platform, label });
  if (sent.body['status'] !== 'accepted') throw new Error(JSON.stringify(sent.body));
  return { replicaId: String(sent.body['replicaId']), cursor: String(sent.body['cursor']) };
}

export function idsOf(synced: Synced, table: string): string[] {
  return [...(synced.rows.get(table)?.keys() ?? [])].sort();
}
