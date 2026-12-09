import { and, asc, gt, inArray, sql, type SQL } from 'drizzle-orm';
import { jdAreaSchema, syncCategorySchema } from '@uw/contracts';
import { jdCategories } from '@uw/db/schema';
import { holdableAreas } from '../areas.ts';
import { pageOf, type Keyed, type SyncReader, type SyncSource } from '../source.ts';
import { isoOf } from './keys.ts';

type CategoryRow = typeof jdCategories.$inferSelect;

const CODE = /^[0-9]{2}$/;

function visibleCategories(reader: SyncReader): SQL | null {
  const decades = holdableAreas(reader.actor, reader.at, reader.holds).map((area) =>
    area.charAt(0),
  );
  return decades.length === 0 ? null : inArray(sql`substr(${jdCategories.code}, 1, 1)`, decades);
}

function synced(row: CategoryRow): Keyed<'jd_categories'> {
  const decade = row.code.charAt(0);
  return {
    key: row.code,
    area: jdAreaSchema.parse(`${decade}0-${decade}9`),
    row: syncCategorySchema.parse({
      code: row.code,
      name: row.name,
      updatedAt: isoOf(row.updatedAt),
    }),
  };
}

async function categoriesWhere(
  reader: SyncReader,
  where: SQL | undefined,
  limit: number,
): Promise<Keyed<'jd_categories'>[]> {
  const visible = visibleCategories(reader);
  if (visible === null) return [];
  const rows = await reader.db
    .select()
    .from(jdCategories)
    .where(and(visible, where))
    .orderBy(asc(jdCategories.code))
    .limit(limit);
  return rows.map(synced);
}

export const jdCategoriesSource: SyncSource<'jd_categories'> = {
  table: 'jd_categories',
  eligibility: 'sync',
  scope: 'readable',
  read: async (reader, keys) => {
    const codes = [...new Set(keys)].filter((key) => CODE.test(key));
    if (codes.length === 0) return [];
    return categoriesWhere(reader, inArray(jdCategories.code, codes), codes.length);
  },
  boot: async (reader, { after, limit }) => {
    const from = after !== null && CODE.test(after) ? after : null;
    const rows = await categoriesWhere(
      reader,
      from === null ? undefined : gt(jdCategories.code, from),
      limit,
    );
    return pageOf(rows, limit);
  },
};
