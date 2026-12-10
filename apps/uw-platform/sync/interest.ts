import { sql } from 'drizzle-orm';
import { jdAreaSchema, type JdArea } from '@uw/contracts';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { mayHoldArea } from './areas.ts';

const MOST_HELD_AREAS = 20;
const VIEW_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

type Interest = { jd_area: string };

export async function heldAreasOf(db: Executor, actor: Principal, at: Date): Promise<JdArea[]> {
  if (actor.kind !== 'person' || actor.personId === null) return [];
  const since = new Date(at.getTime() - VIEW_WINDOW_MS);
  const rows = await db.execute<Interest>(sql`
    SELECT jd_area FROM (
      SELECT p.jd_area, v.viewed_at AS seen FROM page_views v JOIN pages p ON p.id = v.page_id
        WHERE v.person_id = ${actor.personId} AND v.viewed_at >= ${since.toISOString()}::timestamptz
      UNION ALL
      SELECT p.jd_area, f.created_at FROM page_favourites f JOIN pages p ON p.id = f.page_id
        WHERE f.person_id = ${actor.personId}
      UNION ALL
      SELECT t.jd_area, coalesce(t.updated_at, t.created_at) FROM tasks t
        WHERE t.status NOT IN ('done', 'dismissed')
          AND (t.created_by = ${actor.identity} OR ${actor.personId}::uuid = ANY(t.assignees))
    ) AS interest
    GROUP BY jd_area
    ORDER BY max(seen) DESC, jd_area`);
  return [...rows]
    .map((row) => jdAreaSchema.parse(row.jd_area))
    .filter((area) => mayHoldArea(actor, area, at))
    .slice(0, MOST_HELD_AREAS);
}
