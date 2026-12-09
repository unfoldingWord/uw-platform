import { readFileSync } from 'node:fs';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { collectionDefinitionSchema } from '@uw/contracts';
import { closeEmbeddedTemplate } from './embedded.ts';
import { collectionProperties, collections } from './schema.ts';
import { databaseTargets, type DatabaseTarget, type OpenedDatabase } from './test-targets.ts';

afterAll(closeEmbeddedTemplate);

type Db = OpenedDatabase['db'];

const migration = readFileSync(
  new URL('./migrations/0113_collection_titles_internal.sql', import.meta.url),
  'utf8',
);

type Stored = {
  readonly key: string;
  readonly config: { readonly type: string };
  readonly classification: string;
};

const legacy = '00000000-0000-4000-8000-000000000c10';
const fromPage = '00000000-0000-4000-8000-000000000c30';
const plain = '00000000-0000-4000-8000-000000000c20';
const rule = { steward: null, role: 'editor', owner: false };

const title = (classification: string) => ({
  key: 'name',
  name: 'Name',
  config: { type: 'title' },
  source: { kind: 'column', column: 'title' },
  classification,
  rule: classification === 'internal' ? null : rule,
  required: false,
  hide_when_empty: false,
  section: null,
  description: '',
});

const notes = {
  key: 'notes',
  name: 'Notes',
  config: { type: 'text' },
  source: { kind: 'frontmatter' },
  classification: 'restricted',
  rule,
  required: false,
  hide_when_empty: false,
  section: null,
  description: '',
};

async function migrate(db: Db): Promise<void> {
  await db.transaction(async (tx) => {
    for (const statement of migration.split('--> statement-breakpoint')) {
      await tx.execute(sql.raw(statement));
    }
  });
}

function openDatabase(target: DatabaseTarget): () => Db {
  let opened: OpenedDatabase | undefined;
  beforeAll(async () => {
    opened = await target.open();
  }, 60_000);
  afterAll(() => opened?.close());
  return () => {
    if (!opened) throw new Error('the database did not open');
    return opened.db;
  };
}

async function seedCollection(
  db: Db,
  id: string,
  key: string,
  properties: readonly Stored[],
): Promise<void> {
  await db.insert(collections).values({
    id,
    key,
    name: key,
    jdArea: '80-89',
    rowSource: 'pages',
    pageType: 'entry',
    description: '',
    locked: false,
    version: 1,
    createdBy: 'human:00000000-0000-4000-8000-000000000c01',
  });
  await db.insert(collectionProperties).values(
    properties.map((definition, position) => ({
      collectionId: id,
      key: definition.key,
      type: definition.config.type,
      classification: definition.classification,
      position,
      definition,
    })),
  );
}

async function definitionOf(db: Db, id: string): Promise<unknown> {
  const [row] = await db.select().from(collections).where(eq(collections.id, id));
  const properties = await db
    .select()
    .from(collectionProperties)
    .where(eq(collectionProperties.collectionId, id))
    .orderBy(collectionProperties.position);
  return {
    key: row?.key,
    name: row?.name,
    jdArea: row?.jdArea,
    rowSource: row?.rowSource,
    pageType: row?.pageType,
    description: row?.description,
    locked: row?.locked,
    properties: properties.map((property) => property.definition),
  };
}

function keepsTheOldKeyRestricted(db: () => Db): void {
  it('keeps the old title key restricted under the same rule, so what it withheld stays withheld', async () => {
    const loaded = collectionDefinitionSchema.parse(await definitionOf(db(), legacy));
    const kept = loaded.properties.find((property) => property.key === 'name');
    expect(kept).toMatchObject({
      config: { type: 'text' },
      source: { kind: 'frontmatter' },
      classification: 'restricted',
      rule,
      hide_when_empty: true,
    });
    const stored = await db()
      .select({
        key: collectionProperties.key,
        classification: collectionProperties.classification,
      })
      .from(collectionProperties)
      .where(eq(collectionProperties.collectionId, legacy))
      .orderBy(collectionProperties.position);
    expect(
      stored.filter((row) => row.classification === 'restricted').map((row) => row.key),
    ).toEqual(['notes', 'name']);
  });
}

function titlesBecomeInternal(db: () => Db): void {
  it('makes a title saved restricted internal under a new key, so the collection loads again', async () => {
    await seedCollection(db(), legacy, 'legacy_notes', [title('restricted'), notes]);
    await seedCollection(db(), plain, 'plain_notes', [title('internal'), notes]);
    expect(collectionDefinitionSchema.safeParse(await definitionOf(db(), legacy)).success).toBe(
      false,
    );
    await migrate(db());
    const loaded = collectionDefinitionSchema.parse(await definitionOf(db(), legacy));
    const [renamed] = loaded.properties;
    expect(renamed).toMatchObject({ config: { type: 'title' }, classification: 'internal' });
    expect(renamed?.rule).toBeNull();
    expect(renamed?.key).toMatch(/^title_[0-9a-f]{12}$/);
  });

  keepsTheOldKeyRestricted(db);

  it('reads the page title for a title that read page frontmatter, so rows keep a name', async () => {
    const frontmatterTitle = { ...title('restricted'), source: { kind: 'frontmatter' } };
    await seedCollection(db(), fromPage, 'from_page', [frontmatterTitle, notes]);
    await migrate(db());
    const loaded = collectionDefinitionSchema.parse(await definitionOf(db(), fromPage));
    const titleProperty = loaded.properties.find((p) => p.config.type === 'title');
    expect(titleProperty).toMatchObject({
      source: { kind: 'column', column: 'title' },
      classification: 'internal',
    });
    expect(loaded.properties.find((p) => p.key === 'name')).toMatchObject({
      classification: 'restricted',
      rule,
    });
  });

  it('leaves every other restricted property, and an internal title, as they were', async () => {
    const legacyNotes = collectionDefinitionSchema.parse(await definitionOf(db(), legacy));
    expect(legacyNotes.properties[1]).toMatchObject({
      key: 'notes',
      classification: 'restricted',
      rule,
    });
    const kept = collectionDefinitionSchema.parse(await definitionOf(db(), plain));
    expect(kept.properties.map((property) => [property.key, property.classification])).toEqual([
      ['name', 'internal'],
      ['notes', 'restricted'],
    ]);
  });

  it('changes nothing when it runs again', async () => {
    const before = await definitionOf(db(), legacy);
    await migrate(db());
    expect(await definitionOf(db(), legacy)).toEqual(before);
  });
}

describe('the collection titles internal migration', () => {
  describe.each(databaseTargets.map((target) => [target.name, target] as const))(
    'on the %s database',
    (_name, target) => titlesBecomeInternal(openDatabase(target)),
  );
});
