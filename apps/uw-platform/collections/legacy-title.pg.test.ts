import { readFileSync } from 'node:fs';
import { and, eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Principal } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { collectionProperties, collections, pages, pageVersions } from '@uw/db/schema';
import { pageVersion } from '../pages/history.ts';
import { readPage } from '../pages/store.ts';
import { testPortfolio } from '../testing/collection-definitions.ts';
import { collectionsAt, defined, personWith, rowIn } from '../testing/collections.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { ensureBuiltIns } from './builtins/seed.ts';
import { loadCollection } from './definitions.ts';

const migration = readFileSync(
  new URL('../../../packages/db/migrations/0113_collection_titles_internal.sql', import.meta.url),
  'utf8',
);

const financeOnly = { steward: '20-29', role: 'viewer', owner: false };
const SECRET = 'Codename Juniper';

type Rig = { readonly editor: Principal; readonly finance: Principal; readonly row: string };

async function migrate(db: Database): Promise<void> {
  await db.transaction(async (tx) => {
    for (const statement of migration.split('--> statement-breakpoint')) {
      await tx.execute(sql.raw(statement));
    }
  });
}

async function restrictTheTitleAsBefore(db: Database): Promise<void> {
  const [found] = await db
    .select({ id: collections.id })
    .from(collections)
    .where(eq(collections.key, testPortfolio.key));
  if (found === undefined) throw new Error('the test portfolio is not defined');
  await db
    .update(collectionProperties)
    .set({
      classification: 'restricted',
      definition: sql`jsonb_set(jsonb_set(${collectionProperties.definition}, '{classification}', '"restricted"'), '{rule}', ${JSON.stringify(financeOnly)}::jsonb)`,
    })
    .where(
      and(eq(collectionProperties.collectionId, found.id), eq(collectionProperties.key, 'name')),
    );
}

async function storeTheSecret(db: Database, pageId: string): Promise<void> {
  const secret = JSON.stringify({ name: SECRET });
  await db
    .update(pages)
    .set({ frontmatter: sql`${pages.frontmatter} || ${secret}::jsonb` })
    .where(eq(pages.id, pageId));
  await db
    .update(pageVersions)
    .set({ frontmatter: sql`${pageVersions.frontmatter} || ${secret}::jsonb` })
    .where(eq(pageVersions.pageId, pageId));
}

function withLegacyTitle(work: (db: Database, rig: Rig) => Promise<void>) {
  return withAppDatabase(async (db) => {
    await ensureBuiltIns(db, collectionsAt);
    const admin = await personWith(db, 'ana', [
      { role: 'admin', area: '60-69' },
      { role: 'viewer', area: '00-09' },
    ]);
    const editor = await personWith(db, 'ed', [
      { role: 'editor', area: '60-69' },
      { role: 'viewer', area: '00-09' },
    ]);
    const finance = await personWith(db, 'fin', [
      { role: 'editor', area: '60-69' },
      { role: 'viewer', area: '20-29' },
      { role: 'viewer', area: '00-09' },
    ]);
    await defined(db, admin, testPortfolio);
    const row = await rowIn(db, finance, {
      collection: 'tportfolio',
      jdArea: '60-69',
      title: 'Bible',
    });
    await restrictTheTitleAsBefore(db);
    await storeTheSecret(db, row);
    await work(db, { editor, finance, row });
  });
}

async function frontmatterOf(db: Database, reader: Principal, row: string) {
  const current = await readPage(db, reader, row, collectionsAt);
  const first = await pageVersion(db, reader, { pageId: row, version: 1 }, collectionsAt);
  return { current: current?.frontmatter, first: first?.page.frontmatter };
}

async function keepsTheSecretWithheld(db: Database, { editor, finance, row }: Rig): Promise<void> {
  const before = await frontmatterOf(db, editor, row);
  expect(before.current).not.toHaveProperty('name');
  expect(before.first).not.toHaveProperty('name');
  await expect(loadCollection(db, testPortfolio.key)).rejects.toThrow();
  await migrate(db);
  const loaded = await loadCollection(db, testPortfolio.key);
  const titleProperty = loaded?.definition.properties.find((p) => p.config.type === 'title');
  expect(titleProperty?.classification).toBe('internal');
  const after = await frontmatterOf(db, editor, row);
  expect(after.current).not.toHaveProperty('name');
  expect(after.first).not.toHaveProperty('name');
  const granted = await frontmatterOf(db, finance, row);
  expect(granted.current).toMatchObject({ name: SECRET });
  expect(granted.first).toMatchObject({ name: SECRET });
}

describe.skipIf(!testServer)('#297 a title restricted before titles became internal', () => {
  it('loads after the upgrade and still withholds its key from current and historical page reads', () =>
    withLegacyTitle(keepsTheSecretWithheld));
});
