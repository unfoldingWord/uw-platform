import { randomUUID } from 'node:crypto';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import type { Database } from '@uw/db/client';
import { seedPage } from '@uw/db/test-seed';
import { clock } from '../github/testing/ship-rig.ts';
import { platformStore } from '../ports/store.ts';
import { gateWorld, type GateWorld } from '../testing/gate-world.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { getHtml } from '../testing/views.ts';
import { gatePath, pagePath } from './parts/paths.ts';

const bodyMd = '## What will change\n\nWire the run host to the queue.\n';

async function documentOf(world: GateWorld, email: string): Promise<Document> {
  const path = gatePath(world.item.harnessId, world.item.itemId);
  const html = await getHtml(world.db, email, path, {}, clock);
  return new JSDOM(html.text).window.document;
}

async function seedPlan(world: GateWorld, jdArea?: string): Promise<string> {
  const harness = await platformStore(world.db).transaction((tx) =>
    tx.harnesses.read.byId(world.item.harnessId),
  );
  const id = randomUUID();
  await seedPage(world.db, {
    id,
    type: 'plan',
    status: 'active',
    jdArea: jdArea ?? harness?.jdArea ?? '',
    slug: `plan-${world.item.itemId}`,
    title: `Plan for ${world.item.title}`,
    bodyMd,
    frontmatter: {
      item: world.item.itemId,
      risk_tier: 'low',
      risk_domains: [],
      files: ['apps/run-host/queue.ts'],
    },
  });
  return id;
}

function planSection(document: Document): Element | null {
  const heading = [...document.querySelectorAll('main h2')].find(
    (element) => element.textContent === 'The plan',
  );
  return heading?.closest('section') ?? null;
}

async function showsThePlan(db: Database): Promise<void> {
  const world = await gateWorld(db);
  expect(planSection(await documentOf(world, world.kimEmail))).toBeNull();
  const id = await seedPlan(world);
  const section = planSection(await documentOf(world, world.kimEmail));
  expect(section?.textContent).toContain('Wire the run host to the queue.');
  const link = section?.querySelector('a');
  expect(link?.getAttribute('href')).toBe(pagePath(id));
  expect(link?.textContent).toBe(`Plan for ${world.item.title}`);
}

async function hidesAPlanTheReaderCannotSee(db: Database): Promise<void> {
  const world = await gateWorld(db);
  await seedPlan(world, '30-39');
  expect(planSection(await documentOf(world, world.viewerEmail))).toBeNull();
}

describe.skipIf(!testServer)('PE-11 the gate shows the item plan', () => {
  it('a gate shows the plan page linked to its item above the decision', () =>
    withAppDatabase(showsThePlan));

  it('a gate leaves out a plan its reader may not read', () =>
    withAppDatabase(hidesAPlanTheReaderCannotSee));
});
