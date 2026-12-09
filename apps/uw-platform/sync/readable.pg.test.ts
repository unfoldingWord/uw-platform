import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { collectionDefinitionSchema, type Principal } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { ensureBuiltIns } from '../collections/builtins/seed.ts';
import { nameCategory } from '../pages/categories.ts';
import { collectionsAt, defined, rowIn } from '../testing/collections.ts';
import { testPortfolio } from '../testing/collection-definitions.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import {
  caller,
  pageIn,
  personWith,
  registered,
  syncUntilDone,
  type Synced,
  viewed,
} from '../testing/sync-world.ts';

const notes = collectionDefinitionSchema.parse({
  ...testPortfolio,
  key: 'tnotes',
  name: 'Notes',
  jdArea: '80-89',
  properties: [
    ...testPortfolio.properties.filter((property) => property.key === 'name'),
    {
      key: 'diagnosis',
      name: 'Diagnosis',
      source: { kind: 'frontmatter' },
      config: { type: 'text' },
      classification: 'sensitive',
      rule: { steward: '80-89', role: 'viewer', owner: false },
    },
    {
      key: 'topic',
      name: 'Topic',
      source: { kind: 'frontmatter' },
      config: { type: 'text' },
    },
  ],
});

const infrastructure = { ...testPortfolio, key: 'tinfra', name: 'Infrastructure', jdArea: '30-39' };

function rowsOf(synced: Synced, table: string): Record<string, unknown>[] {
  return [...(synced.rows.get(table)?.values() ?? [])];
}

async function namedCategories(db: Database, admin: Principal): Promise<void> {
  for (const category of ['31', '61', '81']) {
    const command = {
      command: 'name_category',
      requestId: randomUUID(),
      category,
      name: `Category ${category}`,
    } as const;
    expect(await nameCategory(db, admin, command, collectionsAt)).toEqual({ ok: true });
  }
}

async function worldFor(db: Database): Promise<{ reader: Principal; row: string }> {
  await ensureBuiltIns(db, collectionsAt);
  const admin = await personWith(db, 'boss', [{ role: 'admin', area: null }]);
  const reader = await personWith(db, 'rea', [
    { role: 'viewer', area: '80-89' },
    { role: 'viewer', area: '60-69' },
    { role: 'viewer', area: '00-09' },
  ]);
  await defined(db, admin, testPortfolio);
  await defined(db, admin, infrastructure);
  await defined(db, admin, notes);
  await namedCategories(db, admin);
  const row = await rowIn(db, admin, {
    collection: 'tnotes',
    jdArea: '80-89',
    title: 'Visit',
    values: { diagnosis: 'Private', topic: 'Travel' },
  });
  await viewed(db, reader, row);
  await viewed(db, reader, await pageIn(db, '60-69', 'Personnel file'));
  return { reader, row };
}

function expectOnlyHoldableDefinitions(synced: Synced): void {
  const collections = rowsOf(synced, 'collections');
  const keys = collections.map((collection) => collection['key']);
  expect(keys).toContain('tnotes');
  expect(keys).not.toContain('tportfolio');
  expect(keys).not.toContain('tinfra');
  expect(collections.map((collection) => collection['jdArea'])).not.toContain('60-69');
  const ids = new Set(collections.map((collection) => collection['id']));
  const properties = rowsOf(synced, 'collection_properties');
  expect(properties.every((property) => ids.has(property['collectionId']))).toBe(true);
  expect(properties.map((property) => property['key'])).toContain('topic');
  expect(properties.map((property) => property['key'])).not.toContain('diagnosis');
  const codes = rowsOf(synced, 'jd_categories').map((category) => category['code']);
  expect(codes).toContain('81');
  expect(codes).not.toContain('31');
  expect(codes).not.toContain('61');
}

async function sendsOnlyHoldableDefinitions(db: Database): Promise<void> {
  const { reader, row } = await worldFor(db);
  const call = caller(db, reader);
  const { replicaId, cursor } = await registered(call);
  const synced = await syncUntilDone(call, replicaId, { cursor, held: [] });
  expect(synced.areas).toEqual(['80-89']);
  expectOnlyHoldableDefinitions(synced);
  const frontmatter = synced.rows.get('pages')?.get(row)?.['frontmatter'];
  expect(frontmatter).toMatchObject({ topic: 'Travel' });
  expect(frontmatter).not.toHaveProperty('diagnosis');
}

describe.skipIf(!testServer)('the sync pull of definitions', () => {
  it('OF-3 a reader is sent no collection, property or category of an area it may not hold, and no sensitive property', () =>
    withAppDatabase(sendsOnlyHoldableDefinitions));
});
