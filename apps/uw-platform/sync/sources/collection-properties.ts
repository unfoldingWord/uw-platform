import { and, asc, eq, gt, inArray, ne, type SQL } from 'drizzle-orm';
import { jdAreaSchema, syncCollectionPropertySchema, type JdArea } from '@uw/contracts';
import { collectionProperties, collections } from '@uw/db/schema';
import { pageOf, type Keyed, type SyncReader, type SyncSource } from '../source.ts';
import { visibleCollections } from './collections.ts';
import { uuidAfter, uuidKeys } from './keys.ts';

type PropertyRow = typeof collectionProperties.$inferSelect;

const ACCESS_DETAIL: ReadonlySet<string> = new Set(['rule']);

function shownDefinition(definition: unknown): Record<string, unknown> {
  if (typeof definition !== 'object' || definition === null) return {};
  return Object.fromEntries(Object.entries(definition).filter(([key]) => !ACCESS_DETAIL.has(key)));
}

function synced(row: PropertyRow, area: JdArea): Keyed<'collection_properties'> {
  const definition = shownDefinition(row.definition);
  return {
    key: row.id,
    area,
    row: syncCollectionPropertySchema.parse({
      id: row.id,
      collectionId: row.collectionId,
      key: row.key,
      name: new Map(Object.entries(definition)).get('name') ?? row.key,
      type: row.type,
      position: row.position,
      definition,
    }),
  };
}

async function propertiesWhere(
  reader: SyncReader,
  where: SQL | undefined,
  limit: number,
): Promise<Keyed<'collection_properties'>[]> {
  const visible = visibleCollections(reader);
  if (visible === null) return [];
  const rows = await reader.db
    .select({ property: collectionProperties, area: collections.jdArea })
    .from(collectionProperties)
    .innerJoin(collections, eq(collections.id, collectionProperties.collectionId))
    .where(and(visible, ne(collectionProperties.classification, 'sensitive'), where))
    .orderBy(asc(collectionProperties.id))
    .limit(limit);
  return rows.map((row) => synced(row.property, jdAreaSchema.parse(row.area)));
}

export const collectionPropertiesSource: SyncSource<'collection_properties'> = {
  table: 'collection_properties',
  eligibility: 'sync',
  scope: 'readable',
  read: async (reader, keys) => {
    const ids = uuidKeys(keys);
    if (ids.length === 0) return [];
    return propertiesWhere(reader, inArray(collectionProperties.id, ids), ids.length);
  },
  boot: async (reader, { after, limit }) => {
    const from = uuidAfter(after);
    const rows = await propertiesWhere(
      reader,
      from === null ? undefined : gt(collectionProperties.id, from),
      limit,
    );
    return pageOf(rows, limit);
  },
};
