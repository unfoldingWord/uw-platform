import { and, asc, eq, gt, inArray, ne, type SQL } from 'drizzle-orm';
import { jdAreaSchema, pageTypeRegistry, syncPageSchema } from '@uw/contracts';
import * as schema from '@uw/db/schema';
import { collectionProperties, pages } from '@uw/db/schema';
import { syncManifest } from '@uw/db/sync-manifest';
import { toPage } from '../../pages/page-row.ts';
import { withoutWithheld } from '../../pages/property-rules.ts';
import { mayHoldArea } from '../areas.ts';
import { pageOf, type Keyed, type SyncReader, type SyncSource } from '../source.ts';
import { isoOf, uuidAfter, uuidKeys } from './keys.ts';

type PageRow = typeof pages.$inferSelect;

const eligibleTypes = syncManifest(schema, pageTypeRegistry).pageTypes.map((entry) => entry.type);

export function visiblePages(reader: SyncReader): SQL | null {
  const areas = reader.areas.filter((area) =>
    mayHoldArea(reader.actor, area, reader.at, reader.holds),
  );
  if (areas.length === 0) return null;
  return (
    and(
      inArray(pages.jdArea, areas),
      inArray(pages.type, eligibleTypes),
      ne(pages.status, 'retired'),
    ) ?? null
  );
}

async function sensitiveKeys(
  reader: SyncReader,
  rows: readonly PageRow[],
): Promise<ReadonlySet<string>> {
  const ids = [
    ...new Set(rows.flatMap((row) => (row.collectionId === null ? [] : [row.collectionId]))),
  ];
  if (ids.length === 0) return new Set();
  const found = await reader.db
    .select({ collectionId: collectionProperties.collectionId, key: collectionProperties.key })
    .from(collectionProperties)
    .where(
      and(
        inArray(collectionProperties.collectionId, ids),
        eq(collectionProperties.classification, 'sensitive'),
      ),
    );
  return new Set(found.map((property) => `${property.collectionId}:${property.key}`));
}

async function shownRow(
  reader: SyncReader,
  row: PageRow,
  sensitive: ReadonlySet<string>,
): Promise<Keyed<'pages'>> {
  const page = await withoutWithheld(
    reader.db,
    reader.actor,
    toPage(row),
    row.collectionId,
    reader.at,
  );
  const frontmatter = Object.fromEntries(
    Object.entries(page.frontmatter).filter(
      ([key]) => !sensitive.has(`${row.collectionId}:${key}`),
    ),
  );
  const synced = syncPageSchema.parse({
    ...page,
    frontmatter,
    collectionId: row.collectionId,
    updatedAt: isoOf(row.updatedAt),
  });
  return { key: row.id, row: synced, area: jdAreaSchema.parse(row.jdArea) };
}

async function shown(reader: SyncReader, rows: readonly PageRow[]): Promise<Keyed<'pages'>[]> {
  const sensitive = await sensitiveKeys(reader, rows);
  const kept: Keyed<'pages'>[] = [];
  for (const row of rows) kept.push(await shownRow(reader, row, sensitive));
  return kept;
}

function startAfter(after: string | null): SQL | undefined {
  return after === null ? undefined : gt(pages.id, after);
}

export const pagesSource: SyncSource<'pages'> = {
  table: 'pages',
  eligibility: 'sync',
  scope: 'interest',
  read: async (reader, keys) => {
    const visible = visiblePages(reader);
    const ids = uuidKeys(keys);
    if (visible === null || ids.length === 0) return [];
    const rows = await reader.db
      .select()
      .from(pages)
      .where(and(visible, inArray(pages.id, ids)));
    return shown(reader, rows);
  },
  boot: async (reader, { after, limit }) => {
    const visible = visiblePages(reader);
    if (visible === null) return { rows: [], next: null };
    const rows = await reader.db
      .select()
      .from(pages)
      .where(and(visible, startAfter(uuidAfter(after))))
      .orderBy(asc(pages.id))
      .limit(limit);
    return pageOf(await shown(reader, rows), limit);
  },
};
