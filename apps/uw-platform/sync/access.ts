import { sql } from 'drizzle-orm';
import type { JdArea, SyncCursor, SyncPullRequest } from '@uw/contracts';
import type { Grant, Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { textArray } from '../collections/query/scope.ts';
import { holdableAreas, isSensitiveArea } from './areas.ts';

export type AccessCheck = { readonly digest: string; readonly stored: string | null };

type GrantParts = { readonly fixed: string; readonly gated: readonly string[] };

const TASKS_COLLECTION = 'tasks';

function grantKey(grant: Grant): string {
  return `${grant.role}@${grant.scopeKind}:${grant.scopeArea ?? ''}`;
}

function grantParts(actor: Principal, at: Date): GrantParts {
  const live = actor.grants.filter(
    (grant) => grant.expiresAt === null || new Date(grant.expiresAt) > at,
  );
  const gates = (grant: Grant) => grant.scopeArea !== null && isSensitiveArea(grant.scopeArea);
  const fixed = live.filter((grant) => !gates(grant)).map(grantKey);
  const gated = live.filter(gates).map((grant) => `${grant.scopeArea ?? ''}#${grantKey(grant)}`);
  return { fixed: fixed.sort().join(','), gated };
}

export async function accessCheck(
  db: Executor,
  replicaId: string,
  actor: Principal,
  at: Date,
  holds: ReadonlySet<JdArea>,
): Promise<AccessCheck> {
  const { fixed, gated } = grantParts(actor, at);
  const holdable = textArray(holdableAreas(actor, at, holds));
  const rows = await db.execute<AccessCheck>(sql`
    WITH relevant AS (
      SELECT c.id, c.jd_area FROM collections c
      WHERE c.key = ${TASKS_COLLECTION} OR c.jd_area = ANY(${holdable})
        OR EXISTS (SELECT 1 FROM pages pg
          WHERE pg.collection_id = c.id AND pg.jd_area = ANY(${holdable}))),
    shaping AS (
      SELECT p.* FROM collection_properties p JOIN relevant r ON r.id = p.collection_id),
    gates AS (
      SELECT jd_area AS area FROM relevant
      UNION SELECT definition #>> '{rule,steward}' FROM shaping)
    SELECT md5(concat_ws('|', ${fixed}::text,
      coalesce((SELECT string_agg(g, ',' ORDER BY g) FROM unnest(${textArray(gated)}) AS g
        WHERE split_part(g, '#', 1) IN (SELECT area FROM gates)), ''),
      coalesce((SELECT string_agg(id::text || ':' || jd_area, ',' ORDER BY id) FROM relevant), ''),
      coalesce((SELECT string_agg(concat_ws(':', s.id::text, s.collection_id::text, s.key,
          s.classification, s.definition -> 'classification', s.definition -> 'rule',
          s.definition -> 'source'), ',' ORDER BY s.id) FROM shaping s), ''))) AS digest,
      (SELECT access_digest FROM replicas WHERE id = ${replicaId}) AS stored`);
  const [row] = [...rows];
  if (row === undefined) throw new Error('the access digest query returns one row');
  return row;
}

export async function recordAccess(db: Executor, replicaId: string, digest: string) {
  await db.execute(sql`UPDATE replicas SET access_digest = ${digest} WHERE id = ${replicaId}`);
}

export function holdsNothing(
  request: SyncPullRequest,
  cursor: SyncCursor,
  holdable: readonly JdArea[],
): boolean {
  const boot = cursor.boot;
  const starting = boot !== null && boot.source === 0 && boot.after === null;
  return (
    starting && boot.areas.length === 0 && request.held.every((area) => !holdable.includes(area))
  );
}
