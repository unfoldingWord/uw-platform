import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testServer } from '@uw/db/test-database';
import { seedPage } from '@uw/db/test-seed';
import {
  VIEWER_80,
  entryFor,
  openRig,
  page,
  summary,
  viewer,
  type Rig,
} from '../testing/context-rig.ts';

async function readablePoliciesInForce(rig: Rig): Promise<void> {
  const frontmatter = { enforcement: 'required', effective_from: '2026-01-01' };
  const [shown, hidden, later] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  await seedPage(rig.db, page(shown, { type: 'policy', slug: 'policy-shown', frontmatter }));
  const elsewhere = { type: 'policy' as const, jdArea: '30-39', frontmatter };
  await seedPage(rig.db, page(hidden, { ...elsewhere, slug: 'policy-hidden' }));
  const notYet = { ...frontmatter, effective_from: '2999-01-01' };
  await seedPage(
    rig.db,
    page(later, { type: 'policy', slug: 'policy-later', frontmatter: notYet }),
  );
  const reader = await viewer(rig, VIEWER_80);
  const context = await reader('resolve_context', { itemId: rig.packageItems.bare });
  expect(context['policies']).toEqual([
    {
      page: { ...summary(shown, 'policy'), slug: 'policy-shown' },
      level: 'organization',
      enforcement: 'required',
      effectiveFrom: '2026-01-01',
      effectiveUntil: null,
    },
  ]);
}

const decided = (on: string, supersedes: string[] = []) => ({
  applies_to: null,
  decided_on: on,
  supersedes,
});

async function decisionsNewestFirst(rig: Rig): Promise<void> {
  const [older, newer, other] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  const seed = (id: string, slug: string, frontmatter: Record<string, unknown>) =>
    seedPage(rig.db, page(id, { type: 'decision', slug, frontmatter }));
  await seed(older, 'decision-older', decided('2026-01-01'));
  await seed(newer, 'decision-newer', decided('2026-06-01', [older]));
  await seed(other, 'decision-other', decided('2026-03-01'));
  const reader = await viewer(rig, VIEWER_80);
  const context = await reader('resolve_context', { itemId: rig.packageItems.bare });
  const decision = (id: string, slug: string, decidedOn: string) => ({
    page: { ...summary(id, 'decision'), slug },
    level: 'organization',
    decidedOn,
    learnings: [],
  });
  expect(context['decisions']).toEqual([
    decision(newer, 'decision-newer', '2026-06-01'),
    decision(other, 'decision-other', '2026-03-01'),
  ]);
}

const learned = (asOf: string, change: Record<string, unknown>) => ({
  confidence: 'confirmed',
  as_of: asOf,
  review_by: null,
  supersedes: [],
  ...change,
});

async function decisionsFirstWithTheirLearnings(rig: Rig): Promise<void> {
  const ids = (): string => crypto.randomUUID();
  const [modified, kept, waiting, replaced, replacing, hidden] = [
    ids(),
    ids(),
    ids(),
    ids(),
    ids(),
    ids(),
  ];
  const modifies = [modified];
  await seedPage(
    rig.db,
    page(modified, {
      type: 'decision',
      slug: 'decision-modified',
      frontmatter: decided('2026-07-01'),
    }),
  );
  const seeds: readonly [string, Record<string, unknown>, Record<string, unknown>][] = [
    [kept, {}, learned('2026-10-02', { kind: 'post_mortem', modifies })],
    [waiting, { status: 'suggested' }, learned('2026-10-03', { modifies })],
    [replaced, {}, learned('2026-10-04', { kind: 'pivot', modifies })],
    [replacing, {}, learned('2026-10-05', { supersedes: [replaced] })],
    [hidden, { jdArea: '30-39' }, learned('2026-10-06', { kind: 'audit_finding', modifies })],
  ];
  for (const [id, change, frontmatter] of seeds) {
    const slug = `learning-${id.slice(0, 8)}`;
    await seedPage(rig.db, page(id, { type: 'learning', slug, frontmatter, ...change }));
  }
  const reader = await viewer(rig, VIEWER_80);
  const context = await reader('resolve_context', { itemId: rig.packageItems.bare });
  expect(Object.keys(context)[0]).toBe('decisions');
  expect(entryFor(context['decisions'], modified)).toMatchObject({
    decidedOn: '2026-07-01',
    learnings: [kept],
  });
  expect(entryFor(context['learnings'], replaced)).toBeUndefined();
  expect(entryFor(context['learnings'], kept)).toMatchObject({
    kind: 'post_mortem',
    modifies: [modified],
    tier: 'area',
    contradicts: false,
  });
}

describe.skipIf(!testServer)('PO-3 resolve_context carries the policies and decisions', () => {
  let rig: Rig | null = null;
  beforeAll(async () => {
    rig = await openRig();
  });
  afterAll(async () => {
    await rig?.drop();
  });
  const open = (): Rig => {
    if (rig === null) throw new Error('the rig is not open');
    return rig;
  };

  it('answers the organization policies in force that the caller may read', () =>
    readablePoliciesInForce(open()));

  it('answers the decisions that apply, newest first, leaving out one a later decision supersedes', () =>
    decisionsNewestFirst(open()));

  it('PE-16 answers decisions first, each with the active readable learnings that modify it', () =>
    decisionsFirstWithTheirLearnings(open()));
});
