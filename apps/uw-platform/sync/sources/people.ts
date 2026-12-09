import { and, asc, gt, inArray, ne, type SQL } from 'drizzle-orm';
import { syncPersonSchema } from '@uw/contracts';
import { can, DIRECTORY_AREA } from '@uw/core/acl';
import { people } from '@uw/db/schema';
import { pageOf, type Keyed, type SyncReader, type SyncSource } from '../source.ts';
import { uuidAfter, uuidKeys } from './keys.ts';

async function peopleWhere(
  reader: SyncReader,
  where: SQL | undefined,
  limit: number,
): Promise<Keyed<'people'>[]> {
  if (!can(reader.actor, 'read', { kind: 'area', area: DIRECTORY_AREA }, reader.at)) return [];
  const rows = await reader.db
    .select({ id: people.id, name: people.displayName })
    .from(people)
    .where(and(ne(people.status, 'pending'), where))
    .orderBy(asc(people.id))
    .limit(limit);
  return rows.map((row) => ({
    key: row.id,
    row: syncPersonSchema.parse(row),
    area: DIRECTORY_AREA,
  }));
}

export const peopleSource: SyncSource<'people'> = {
  table: 'people',
  eligibility: 'cache_readonly',
  scope: 'readable',
  read: async (reader, keys) => {
    const ids = uuidKeys(keys);
    if (ids.length === 0) return [];
    return peopleWhere(reader, inArray(people.id, ids), ids.length);
  },
  boot: async (reader, { after, limit }) => {
    const from = uuidAfter(after);
    const rows = await peopleWhere(reader, from === null ? undefined : gt(people.id, from), limit);
    return pageOf(rows, limit);
  },
};
