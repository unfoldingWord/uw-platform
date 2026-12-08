import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  collectionDefinitionSchema,
  rowQuerySchema,
  viewSettingsSchema,
  type CollectionDefinition,
  type Principal,
  type RowQuery,
} from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { pageVersion } from '../pages/history.ts';
import { readPage } from '../pages/store.ts';
import {
  accepted,
  collectionsAt,
  defined,
  personWith,
  query,
  replyOf,
  requestOf,
  rowIn,
} from '../testing/collections.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { getHtml } from '../testing/views.ts';
import { loadCollection } from './definitions.ts';
import { readGroupSums, readRow } from './reader.ts';
import { setProperty } from './rows.ts';
import { saveView } from './view-commands.ts';

const HOME = '60-69';
const AWAY = '70-79';
const HOME_MARGIN = 1717;
const AWAY_MARGIN = 4242;

const rowAreaEditors = { steward: null, role: 'editor', owner: false } as const;
const fm = { kind: 'frontmatter' } as const;
const derived = { kind: 'derived' } as const;
const title = {
  key: 'name',
  name: 'Name',
  config: { type: 'title' },
  source: { kind: 'column', column: 'title' },
};

const ledger: CollectionDefinition = collectionDefinitionSchema.parse({
  key: 'tledger',
  name: 'Ledgers',
  jdArea: HOME,
  rowSource: 'pages',
  pageType: 'entry',
  properties: [
    title,
    {
      key: 'kind',
      name: 'Kind',
      source: fm,
      config: { type: 'select', options: [{ id: 'plain', name: 'Plain' }] },
    },
    {
      key: 'margin',
      name: 'Margin',
      source: fm,
      config: { type: 'number' },
      classification: 'restricted',
      rule: rowAreaEditors,
    },
    {
      key: 'rating',
      name: 'Rating',
      source: fm,
      config: {
        type: 'select',
        options: [
          { id: 'low', name: 'Low' },
          { id: 'high', name: 'High' },
        ],
      },
      classification: 'restricted',
      rule: rowAreaEditors,
    },
    {
      key: 'margin_total',
      name: 'Margin total',
      source: derived,
      config: { type: 'computed', computed: { function: 'sum', inputs: ['margin'] } },
    },
  ],
});

const book: CollectionDefinition = collectionDefinitionSchema.parse({
  key: 'tbook',
  name: 'Books',
  jdArea: HOME,
  rowSource: 'pages',
  pageType: 'entry',
  properties: [
    title,
    {
      key: 'ledgers',
      name: 'Ledgers',
      source: derived,
      config: { type: 'relation', relation: { target: 'tledger', multiple: true } },
    },
    {
      key: 'ledger_margin',
      name: 'Ledger margin',
      source: derived,
      config: {
        type: 'rollup',
        rollup: { relation: 'ledgers', property: 'margin', function: 'sum' },
      },
    },
  ],
});

const shelf: CollectionDefinition = collectionDefinitionSchema.parse({
  key: 'tshelf',
  name: 'Shelves',
  jdArea: HOME,
  rowSource: 'pages',
  pageType: 'entry',
  properties: [
    title,
    {
      key: 'held',
      name: 'Held',
      source: derived,
      config: { type: 'relation', relation: { target: 'tledger', multiple: true } },
      classification: 'restricted',
      rule: rowAreaEditors,
    },
    {
      key: 'held_count',
      name: 'Held count',
      source: derived,
      config: { type: 'rollup', rollup: { relation: 'held', property: null, function: 'count' } },
    },
    {
      key: 'held_kinds',
      name: 'Held kinds',
      source: derived,
      config: {
        type: 'rollup',
        rollup: { relation: 'held', property: 'kind', function: 'show_unique' },
      },
    },
  ],
});

type Rig = {
  readonly owner: Principal;
  readonly reader: Principal;
  readonly both: Principal;
  readonly home: string;
  readonly away: string;
  readonly viewId: string;
};

async function ledgerRow(db: Database, owner: Principal, area: string, margin: number) {
  return rowIn(db, owner, {
    collection: 'tledger',
    jdArea: area,
    title: area === HOME ? 'Home ledger' : 'Away ledger',
    values: { kind: 'plain', margin, rating: area === HOME ? 'low' : 'high' },
  });
}

async function sharedView(db: Database, owner: Principal): Promise<string> {
  const viewId = randomUUID();
  const settings = viewSettingsSchema.parse({ name: 'All', layout: 'table', scope: 'shared' });
  accepted(
    await saveView(
      db,
      { command: 'save_view', requestId: randomUUID(), collection: 'tledger', viewId, settings },
      requestOf(owner),
    ),
  );
  return viewId;
}

function withRig(work: (db: Database, rig: Rig) => Promise<void>) {
  return withAppDatabase(async (db) => {
    const owner = await personWith(db, 'owen', [{ role: 'admin', area: null }]);
    const reader = await personWith(db, 'rae', [
      { role: 'editor', area: HOME },
      { role: 'viewer', area: AWAY },
    ]);
    const both = await personWith(db, 'bo', [
      { role: 'editor', area: HOME },
      { role: 'editor', area: AWAY },
    ]);
    await defined(db, owner, ledger);
    await defined(db, owner, book);
    await defined(db, owner, shelf);
    const home = await ledgerRow(db, owner, HOME, HOME_MARGIN);
    const away = await ledgerRow(db, owner, AWAY, AWAY_MARGIN);
    const viewId = await sharedView(db, owner);
    await work(db, { owner, reader, both, home, away, viewId });
  });
}

async function storedLedger(db: Database) {
  const stored = await loadCollection(db, 'tledger');
  if (stored === null) throw new Error('no ledger collection');
  return stored;
}

async function valuesByRow(db: Database, actor: Principal) {
  const reply = await replyOf(db, actor, 'tledger');
  return new Map(reply.rows.map((row) => [row.id, row.values]));
}

function shown(values: Readonly<Record<string, unknown>> | undefined, key: string): unknown {
  return values?.[key] ?? null;
}

const marginOver = (least: number) =>
  ({
    kind: 'group',
    conjunction: 'and',
    children: [{ kind: 'condition', property: 'margin', operator: 'gt', value: least }],
  }) as const;

const byKind: Partial<RowQuery> = { group: { property: 'kind', by: 'value' } };

async function provesList(db: Database, { reader, both, owner, home, away }: Rig) {
  const seen = await valuesByRow(db, reader);
  expect(shown(seen.get(home), 'margin')).toBe(HOME_MARGIN);
  expect(shown(seen.get(home), 'rating')).toBe('low');
  expect(shown(seen.get(away), 'margin')).toBeNull();
  expect(shown(seen.get(away), 'rating')).toBeNull();
  expect(shown(seen.get(away), 'margin_total')).toBeNull();
  for (const full of [both, owner]) {
    const all = await valuesByRow(db, full);
    expect(shown(all.get(home), 'margin')).toBe(HOME_MARGIN);
    expect(shown(all.get(away), 'margin')).toBe(AWAY_MARGIN);
    expect(shown(all.get(away), 'margin_total')).toBe(AWAY_MARGIN);
  }
}

async function provesSingleRow(db: Database, { reader, both, home, away }: Rig) {
  const stored = await storedLedger(db);
  const mine = await readRow(db, stored, reader, collectionsAt, home);
  const theirs = await readRow(db, stored, reader, collectionsAt, away);
  expect(mine?.values['margin']).toBe(HOME_MARGIN);
  expect(theirs?.title).toBe('Away ledger');
  expect(shown(theirs?.values, 'margin')).toBeNull();
  expect(shown(theirs?.values, 'rating')).toBeNull();
  const full = await readRow(db, stored, both, collectionsAt, away);
  expect(full?.values['margin']).toBe(AWAY_MARGIN);
}

async function provesExports(db: Database, { reader, both, viewId }: Rig) {
  const clock = { now: () => collectionsAt };
  const base = `/api/collections/tledger/views/${viewId}`;
  const csv = await getHtml(db, reader.email ?? '', `${base}/export`, {}, clock);
  expect(csv.status).toBe(200);
  expect(csv.text).toContain('Away ledger');
  expect(csv.text).toContain(String(HOME_MARGIN));
  expect(csv.text).not.toContain(String(AWAY_MARGIN));
  const json = await getHtml(db, reader.email ?? '', `${base}/rows`, {}, clock);
  expect(json.status).toBe(200);
  expect(json.text).toContain(String(HOME_MARGIN));
  expect(json.text).not.toContain(String(AWAY_MARGIN));
  const full = await getHtml(db, both.email ?? '', `${base}/export`, {}, clock);
  expect(full.text).toContain(String(AWAY_MARGIN));
}

async function provesFilter(db: Database, { reader, both }: Rig) {
  const narrowed = await query(db, reader, 'tledger', { filter: marginOver(4000) });
  expect(narrowed).toEqual({ ok: false, reason: 'property_not_readable' });
  const full = await query(db, both, 'tledger', { filter: marginOver(4000) });
  expect(full.ok && full.value.rows.map((row) => row.title)).toEqual(['Away ledger']);
}

async function provesSort(db: Database, { reader, both }: Rig) {
  const sorts = [{ property: 'margin', direction: 'desc' }] as const;
  expect(await query(db, reader, 'tledger', { sorts: [...sorts] })).toEqual({
    ok: false,
    reason: 'property_not_readable',
  });
  const full = await query(db, both, 'tledger', { sorts: [...sorts] });
  expect(full.ok && full.value.rows.map((row) => row.title)).toEqual([
    'Away ledger',
    'Home ledger',
  ]);
}

async function provesGroup(db: Database, { reader, both }: Rig) {
  const group = { property: 'rating', by: 'value' } as const;
  expect(await query(db, reader, 'tledger', { group })).toEqual({
    ok: false,
    reason: 'property_not_readable',
  });
  const full = await query(db, both, 'tledger', { group });
  expect(full.ok && full.value.rows.map((row) => row.group).sort()).toEqual(['high', 'low']);
}

async function provesSums(db: Database, { reader, both }: Rig) {
  const stored = await storedLedger(db);
  const request = { query: rowQuerySchema.parse(byKind), sum: 'margin' };
  expect(await readGroupSums(db, stored, reader, collectionsAt, request)).toBeNull();
  const full = await readGroupSums(db, stored, both, collectionsAt, request);
  expect(full?.get('plain')).toBe(HOME_MARGIN + AWAY_MARGIN);
}

async function provesRollup(db: Database, { owner, reader, both, home, away }: Rig) {
  await rowIn(db, owner, {
    collection: 'tbook',
    jdArea: HOME,
    title: 'Book',
    values: { ledgers: [home, away] },
  });
  const seen = (await replyOf(db, reader, 'tbook')).rows[0]?.values;
  expect(shown(seen, 'ledgers')).toHaveLength(2);
  expect(shown(seen, 'ledger_margin')).toBeNull();
  const full = (await replyOf(db, both, 'tbook')).rows[0]?.values;
  expect(shown(full, 'ledger_margin')).toBe(HOME_MARGIN + AWAY_MARGIN);
}

const heldOver = (least: number) =>
  ({
    kind: 'group',
    conjunction: 'and',
    children: [{ kind: 'condition', property: 'held_count', operator: 'gt', value: least }],
  }) as const;

async function provesRollupThroughRestrictedRelation(db: Database, rig: Rig) {
  const { owner, reader, both, home } = rig;
  await rowIn(db, owner, {
    collection: 'tshelf',
    jdArea: AWAY,
    title: 'Away shelf',
    values: { held: [home] },
  });
  const seen = (await replyOf(db, reader, 'tshelf')).rows[0]?.values;
  expect(shown(seen, 'held')).toBeNull();
  expect(shown(seen, 'held_count')).toBeNull();
  expect(shown(seen, 'held_kinds')).toBeNull();
  expect(await query(db, reader, 'tshelf', { filter: heldOver(0) })).toMatchObject({ ok: false });
  const full = (await replyOf(db, both, 'tshelf')).rows[0]?.values;
  expect(shown(full, 'held_count')).toBe(1);
  expect(shown(full, 'held_kinds')).toEqual(['plain']);
}

async function provesPageRead(db: Database, { reader, both, home, away }: Rig) {
  const mine = await readPage(db, reader, home, collectionsAt);
  expect(mine?.frontmatter).toMatchObject({ margin: HOME_MARGIN, rating: 'low' });
  const theirs = await readPage(db, reader, away, collectionsAt);
  expect(theirs?.title).toBe('Away ledger');
  expect(theirs?.frontmatter).not.toHaveProperty('margin');
  expect(theirs?.frontmatter).not.toHaveProperty('rating');
  expect(theirs?.frontmatter).toMatchObject({ kind: 'plain' });
  const old = await pageVersion(db, reader, { pageId: away, version: 1 }, collectionsAt);
  expect(old?.page.frontmatter).not.toHaveProperty('margin');
  const full = await readPage(db, both, away, collectionsAt);
  expect(full?.frontmatter).toMatchObject({ margin: AWAY_MARGIN });
}

async function provesWriteFollowsRowArea(db: Database, { reader, home, away }: Rig) {
  const guest = await personWith(db, 'gus', [
    { role: 'viewer', area: HOME },
    { role: 'editor', area: AWAY },
  ]);
  const set = (rowId: string) =>
    ({
      command: 'set_property',
      requestId: randomUUID(),
      collection: 'tledger',
      rowId,
      property: 'margin',
      value: 7,
    }) as const;
  accepted(await setProperty(db, set(away), requestOf(guest)));
  expect((await valuesByRow(db, guest)).get(away)?.['margin']).toBe(7);
  expect(shown((await valuesByRow(db, guest)).get(home), 'margin')).toBeNull();
  accepted(await setProperty(db, set(home), requestOf(reader)));
  expect(await setProperty(db, set(away), requestOf(reader))).toMatchObject({
    reason: 'not_permitted',
  });
}

describe.skipIf(!testServer)('a property ruled by its row area reads by each row own area', () => {
  it('lists it on rows of a granting area and not on rows of another', () => withRig(provesList));
  it('reads a single row the same way', () => withRig(provesSingleRow));
  it('exports it to CSV and JSON only for rows of a granting area', () => withRig(provesExports));
  it('drops it from a page read and a page version of a row in another area', () =>
    withRig(provesPageRead));
  it('writes it where the row area grants it, whatever the collection area', () =>
    withRig(provesWriteFollowsRowArea));
});

describe.skipIf(!testServer)('a property readable on only some rows is no side channel', () => {
  it('refuses a filter on it', () => withRig(provesFilter));
  it('refuses a sort on it', () => withRig(provesSort));
  it('refuses a group on it', () => withRig(provesGroup));
  it('withholds a sum of it', () => withRig(provesSums));
  it('withholds a rollup over it', () => withRig(provesRollup));
  it('withholds a rollup through a relation readable on only some rows', () =>
    withRig(provesRollupThroughRestrictedRelation));
});
