import { describe, expect, it } from 'vitest';
import { type Page, type Principal } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { seedGrant, seedPage, seedPerson, type SeedPage } from '@uw/db/test-seed';
import { personOn } from '../testing/kernel.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { learningLinks } from './learning-links.ts';
import { createPage } from './store.ts';

const EDITOR = { id: '00000000-0000-4000-8000-000000002c01', email: 'memory@unfoldingword.org' };
const AREA = '00-09';
const HIDDEN_AREA = '10-19';
const ON = new Date('2026-12-01T12:00:00.000Z');
const PAGE = {
  decision: '00000000-0000-4000-8000-000000002c11',
  hiddenDecision: '00000000-0000-4000-8000-000000002c12',
  retiredDecision: '00000000-0000-4000-8000-000000002c13',
  skill: '00000000-0000-4000-8000-000000002c14',
  older: '00000000-0000-4000-8000-000000002c15',
  newer: '00000000-0000-4000-8000-000000002c16',
};
const DECISION_BODY = '## Context\nC.\n## Decision\nD.\n## Consequences\nQ.';
const facts = { confidence: 'observed', as_of: '2026-11-01', review_by: null };

function seeded(id: string, type: SeedPage['type'], change: Partial<SeedPage> = {}): SeedPage {
  return {
    id,
    type,
    status: 'active',
    jdArea: AREA,
    bodyMd: DECISION_BODY,
    slug: `memory-${id.slice(-4)}`,
    title: `Page ${id.slice(-4)}`,
    frontmatter: type === 'decision' ? { decided_on: '2026-10-01' } : {},
    ...change,
  };
}

async function editor(db: Database): Promise<Principal> {
  await seedPerson(db, EDITOR);
  await seedGrant(db, {
    id: '00000000-0000-4000-8000-000000002c02',
    personId: EDITOR.id,
    role: 'editor',
    scopeKind: 'jd_area',
    scopeArea: AREA,
    grantedAt: new Date('2026-01-01T00:00:00.000Z'),
    expiresAt: null,
  });
  return personOn(db, EDITOR.id, EDITOR.email, ON);
}

async function seedDecisions(db: Database): Promise<void> {
  await seedPage(db, seeded(PAGE.decision, 'decision'));
  await seedPage(db, seeded(PAGE.hiddenDecision, 'decision', { jdArea: HIDDEN_AREA }));
  await seedPage(db, seeded(PAGE.retiredDecision, 'decision', { status: 'retired' }));
  const skill = { name: 'a-skill', description: 'A skill.' };
  await seedPage(db, seeded(PAGE.skill, 'skill', { frontmatter: skill }));
}

function learningCommand(frontmatter: Page['frontmatter']) {
  const pageId = crypto.randomUUID();
  return {
    command: 'create_page' as const,
    requestId: crypto.randomUUID(),
    pageId,
    jdArea: AREA,
    slug: `l-${pageId.slice(0, 8)}`,
    title: 'A post-mortem',
    parentId: null,
    bodyMd: 'What the outage taught us.',
    frontmatter: { ...facts, supersedes: [], ...frontmatter },
    status: 'draft' as const,
    type: 'learning' as const,
  };
}

const create = (db: Database, person: Principal, frontmatter: Page['frontmatter']) =>
  createPage(db, person, learningCommand(frontmatter), crypto.randomUUID(), ON);

async function refusesWhatIsNotAReadableDecision(db: Database): Promise<void> {
  const person = await editor(db);
  await seedDecisions(db);
  const missing = crypto.randomUUID();
  for (const id of [PAGE.skill, PAGE.hiddenDecision, PAGE.retiredDecision, missing]) {
    expect(await create(db, person, { modifies: [PAGE.decision, id] })).toMatchObject({
      ok: false,
      reason: 'decision_not_found',
      detail: { decisions: [id] },
    });
  }
}

async function linksBothWays(db: Database): Promise<void> {
  const person = await editor(db);
  await seedDecisions(db);
  const made = await create(db, person, { kind: 'post_mortem', modifies: [PAGE.decision] });
  if (!made.ok) throw new Error(made.reason);
  expect(made.page.frontmatter).toMatchObject({ kind: 'post_mortem', modifies: [PAGE.decision] });
  const decision = { id: PAGE.decision, type: 'decision', frontmatter: {} };
  expect(await learningLinks(db, person, decision, ON)).toEqual({
    type: 'decision',
    learnings: [{ id: made.page.id, title: 'A post-mortem', status: 'draft', kind: 'post_mortem' }],
  });
  expect(await learningLinks(db, person, made.page, ON)).toEqual({
    type: 'learning',
    decisions: [{ id: PAGE.decision, title: 'Page 2c11', status: 'active' }],
    contradicted: [],
  });
}

async function marksALiveContradiction(db: Database): Promise<void> {
  const person = await editor(db);
  await seedPage(db, seeded(PAGE.older, 'learning', { frontmatter: { ...facts, supersedes: [] } }));
  const made = await create(db, person, { supersedes: [PAGE.older] });
  if (!made.ok) throw new Error(made.reason);
  expect(made.page.frontmatter['contradicts']).toBe(true);
  expect(await learningLinks(db, person, made.page, ON)).toEqual({
    type: 'learning',
    decisions: [],
    contradicted: [{ id: PAGE.older, title: 'Page 2c15', status: 'active' }],
  });
}

describe.skipIf(!testServer)('PE-16 a learning is linked to the decisions it modifies', () => {
  it('PE-16 refuses a learning modifying a page that is not a decision the writer can read', () =>
    withAppDatabase(refusesWhatIsNotAReadableDecision));

  it('PE-16 lists the learning on the decision and the decision on the learning', () =>
    withAppDatabase(linksBothWays));

  it('PE-8 marks a learning that contradicts an older learning still not retired', () =>
    withAppDatabase(marksALiveContradiction));
});
