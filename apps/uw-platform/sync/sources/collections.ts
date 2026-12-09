import { and, asc, gt, inArray, type SQL } from 'drizzle-orm';
import { jdAreaSchema, syncCollectionSchema } from '@uw/contracts';
import { collections } from '@uw/db/schema';
import { holdableAreas } from '../areas.ts';
import { pageOf, type Keyed, type SyncReader, type SyncSource } from '../source.ts';
import { uuidAfter, uuidKeys } from './keys.ts';

type CollectionRow = typeof collections.$inferSelect;

export function visibleCollections(reader: SyncReader): SQL | null {
  const areas = holdableAreas(reader.actor, reader.at, reader.holds);
  return areas.length === 0 ? null : inArray(collections.jdArea, areas);
}

function synced(row: CollectionRow): Keyed<'collections'> {
  return {
    key: row.id,
    area: jdAreaSchema.parse(row.jdArea),
    row: syncCollectionSchema.parse({
      id: row.id,
      key: row.key,
      name: row.name,
      jdArea: row.jdArea,
      rowSource: row.rowSource,
      pageType: row.pageType,
      description: row.description,
    }),
  };
}

async function collectionsWhere(
  reader: SyncReader,
  where: SQL | undefined,
  limit: number,
): Promise<Keyed<'collections'>[]> {
  const visible = visibleCollections(reader);
  if (visible === null) return [];
  const rows = await reader.db
    .select()
    .from(collections)
    .where(and(visible, where))
    .orderBy(asc(collections.id))
    .limit(limit);
  return rows.map(synced);
}

export const collectionsSource: SyncSource<'collections'> = {
  table: 'collections',
  eligibility: 'sync',
  scope: 'readable',
  read: async (reader, keys) => {
    const ids = uuidKeys(keys);
    if (ids.length === 0) return [];
    return collectionsWhere(reader, inArray(collections.id, ids), ids.length);
  },
  boot: async (reader, { after, limit }) => {
    const from = uuidAfter(after);
    const rows = await collectionsWhere(
      reader,
      from === null ? undefined : gt(collections.id, from),
      limit,
    );
    return pageOf(rows, limit);
  },
};
