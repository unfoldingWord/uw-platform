import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { readableAreas } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { pages } from '@uw/db/schema';
import { CASCADE_TYPES } from '../meetings/joins.ts';

const LIMIT = 200;

export type EntityChoice = {
  readonly pageId: string;
  readonly title: string;
  readonly type: string;
  readonly jdArea: string;
};

export async function entityChoices(
  db: Executor,
  actor: Principal,
  at: Date,
): Promise<EntityChoice[]> {
  const readable = readableAreas(actor, at);
  if (readable.kind === 'some' && readable.areas.length === 0) return [];
  const areas = readable.kind === 'all' ? sql`true` : inArray(pages.jdArea, [...readable.areas]);
  return db
    .select({ pageId: pages.id, title: pages.title, type: pages.type, jdArea: pages.jdArea })
    .from(pages)
    .where(and(inArray(pages.type, [...CASCADE_TYPES]), eq(pages.status, 'active'), areas))
    .orderBy(asc(pages.type), asc(pages.title))
    .limit(LIMIT);
}

export async function titlesOf(
  db: Executor,
  actor: Principal,
  pageIds: readonly string[],
  at: Date,
): Promise<ReadonlyMap<string, string>> {
  if (pageIds.length === 0) return new Map();
  const readable = readableAreas(actor, at);
  const rows = await db
    .select({ id: pages.id, title: pages.title, jdArea: pages.jdArea })
    .from(pages)
    .where(inArray(pages.id, [...new Set(pageIds)]));
  const reads = (area: string) =>
    readable.kind === 'all' || readable.areas.some((each) => each === area);
  return new Map(rows.filter((row) => reads(row.jdArea)).map((row) => [row.id, row.title]));
}
