import { describe, expect, it } from 'vitest';
import type { Database } from '@uw/db/client';
import { accepted, addSites, measureArgs, scene, type Scene } from '../testing/measure-scene.ts';
import { MEASURE_AREA, newId } from '../testing/measure-world.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';

async function editSources(db: Database, pageId: string): Promise<unknown[]> {
  const rows = await db.$client`
    SELECT edit_source FROM page_versions WHERE page_id = ${pageId} ORDER BY version`;
  return rows.map((row) => row['edit_source']);
}

function agentOf(made: Scene): string {
  return `agent:${made.world.admin.personId ?? ''}/laptop`;
}

async function provesRowWrites(db: Database): Promise<void> {
  const made = await scene(db);
  const [rowId = ''] = await addSites(made);
  await accepted(made, 'set_property', {
    collection: 'resource',
    rowId,
    property: 'address',
    value: 'https://www.unfoldingword.org/about/',
  });
  expect(await editSources(db, rowId)).toEqual([agentOf(made), agentOf(made)]);
}

async function provesMeasureWrites(db: Database): Promise<void> {
  const made = await scene(db);
  await addSites(made);
  const measureId = newId();
  await accepted(made, 'save_measure', measureArgs(measureId, null));
  const dashboardId = newId();
  await accepted(made, 'save_dashboard', {
    dashboardId,
    expectedVersion: null,
    jdArea: MEASURE_AREA,
    title: 'Website findability',
    slug: 'website-findability',
    intro: 'The SEO and GEO score of every website we maintain.',
    context: { kind: 'organization', resource_kind: 'website' },
    panels: [{ kind: 'status', measure: measureId }],
  });
  expect(await editSources(db, measureId)).toEqual([agentOf(made)]);
  expect(await editSources(db, dashboardId)).toEqual([agentOf(made)]);
}

describe.skipIf(!testServer)('AB-3 every write by a verb records the agent identity', () => {
  it('AB-3 records create_row and set_property in the row page history as agent:<person>/laptop', () =>
    withAppDatabase(provesRowWrites));

  it('AB-3 records save_measure and save_dashboard in their page history as agent:<person>/laptop', () =>
    withAppDatabase(provesMeasureWrites));
});
