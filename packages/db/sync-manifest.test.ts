import { text, uuid } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { pageTypeRegistry, syncTableSchema } from '@uw/contracts';
import { declarationOf, declareTable, tableEntries } from './declarations.ts';
import * as schema from './schema.ts';
import { offlineTables, syncManifest } from './sync-manifest.ts';

const planted = {
  plantedNever: declareTable(
    'planted_never',
    { id: uuid('id').primaryKey() },
    { classification: 'internal', offlineEligibility: 'never' },
  ),
  plantedRestricted: declareTable(
    'planted_restricted',
    { id: uuid('id').primaryKey(), note: text('note') },
    { classification: 'restricted', offlineEligibility: 'sync' },
  ),
  plantedSensitive: declareTable(
    'planted_sensitive',
    { id: uuid('id').primaryKey() },
    { classification: 'sensitive', offlineEligibility: 'cache_readonly' },
  ),
  plantedSync: declareTable(
    'planted_sync',
    { id: uuid('id').primaryKey() },
    { classification: 'internal', offlineEligibility: 'sync' },
  ),
};

const plantedTypes = {
  plain: { classification: 'internal', offlineEligibility: 'sync' },
  secret: { classification: 'sensitive', offlineEligibility: 'sync' },
  ledger: { classification: 'restricted', offlineEligibility: 'never' },
} as const;

function manifestTables(manifest: ReturnType<typeof syncManifest>): string[] {
  return manifest.tables.map(({ table }) => table);
}

const manifest = syncManifest(schema, pageTypeRegistry);
const declared = new Map(offlineTables(schema).map((entry) => [entry.table, entry]));
const plantedSchema = { ...schema, ...planted };
const closedClassifications: ReadonlySet<string> = new Set(['restricted', 'sensitive']);

function closedTablesIn(tables: readonly string[]): string[] {
  const classified = new Map(offlineTables(plantedSchema).map((entry) => [entry.table, entry]));
  return tables.filter((table) =>
    closedClassifications.has(classified.get(table)?.classification ?? ''),
  );
}

function readingRules(): void {
  it('reads every declared table with its classification and eligibility', () => {
    expect(offlineTables(schema).map(({ table }) => table)).toEqual(
      tableEntries(schema).map(({ table }) => table),
    );
    expect(declared.get('pages')).toEqual({
      table: 'pages',
      classification: 'internal',
      offlineEligibility: 'sync',
    });
    expect(declared.get('people')?.offlineEligibility).toBe('cache_readonly');
  });

  it('declares replicas restricted and the change log internal, neither offline', () => {
    expect(declarationOf(schema.replicas)).toEqual({
      classification: 'restricted',
      offlineEligibility: 'never',
    });
    expect(declarationOf(schema.syncChanges)).toEqual({
      classification: 'internal',
      offlineEligibility: 'never',
    });
  });
}

function neverRules(): void {
  it('OF-1 the manifest lists no never table and no never page type', () => {
    const tables = manifestTables(manifest);
    const types = manifest.pageTypes.map(({ type }) => type);
    expect(tables.filter((table) => declared.get(table)?.offlineEligibility === 'never')).toEqual(
      [],
    );
    expect(manifest.pageTypes.filter(({ eligibility }) => eligibility === 'never')).toEqual([]);
    expect(types).not.toContain('impact_story');
    expect(types).not.toContain('transcript');
    expect(tables).not.toContain('replicas');
    expect(tables).not.toContain('sync_changes');
    expect(tables).toContain('pages');
    expect(manifest.tables.find(({ table }) => table === 'people')?.eligibility).toBe(
      'cache_readonly',
    );
  });

  it('OF-1 every sync table that a restricted or sensitive classification names is absent', () => {
    const plantedManifest = syncManifest(plantedSchema, plantedTypes);
    const tables = manifestTables(plantedManifest);
    expect(tables).toContain('planted_sync');
    expect(tables).not.toContain('planted_never');
    expect(tables).not.toContain('planted_restricted');
    expect(tables).not.toContain('planted_sensitive');
    expect(plantedManifest.pageTypes).toEqual([{ type: 'plain', eligibility: 'sync' }]);
    expect(closedTablesIn(tables)).toEqual([]);
    expect(closedTablesIn(manifestTables(manifest))).toEqual([]);
  });
}

function servedRules(): void {
  it('holds every table the sync path serves, with the eligibility it declares', () => {
    const eligibility = new Map(manifest.tables.map((entry) => [entry.table, entry.eligibility]));
    expect(
      syncTableSchema.options.filter(
        (table) => eligibility.get(table) !== declared.get(table)?.offlineEligibility,
      ),
    ).toEqual([]);
  });
}

describe('the sync manifest is generated from the declarations', () => {
  readingRules();
  neverRules();
  servedRules();
});
