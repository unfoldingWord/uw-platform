import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import type { Database } from '@uw/db/client';
import { seedPage, type SeedPage } from '@uw/db/test-seed';
import { person } from '../testing/commands.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { screenProblems } from '../testing/screen-checks.ts';
import { getHtml } from '../testing/views.ts';

const AREA = '00-09';
const PAGE = {
  decision: '00000000-0000-4000-8000-000000002d11',
  postMortem: '00000000-0000-4000-8000-000000002d12',
  older: '00000000-0000-4000-8000-000000002d13',
  hidden: '00000000-0000-4000-8000-000000002d14',
};
const facts = { confidence: 'confirmed', as_of: '2026-11-01', review_by: null, supersedes: [] };

function seeded(id: string, title: string, change: Partial<SeedPage>): SeedPage {
  return {
    id,
    type: 'learning',
    status: 'active',
    jdArea: AREA,
    slug: `memory-view-${id.slice(-4)}`,
    title,
    bodyMd: 'What we learned.',
    frontmatter: facts,
    ...change,
  };
}

async function seedMemory(db: Database): Promise<string> {
  const editor = await person(db, 'memory-view-editor', 'editor', AREA);
  const body = '## Context\nC.\n## Decision\nD.\n## Consequences\nQ.';
  const decided = { decided_on: '2026-10-01' };
  await seedPage(
    db,
    seeded(PAGE.decision, 'One queue per team', {
      type: 'decision',
      bodyMd: body,
      frontmatter: decided,
    }),
  );
  await seedPage(db, seeded(PAGE.older, 'Queues work best small', {}));
  const modifies = [PAGE.decision];
  const kind = 'post_mortem';
  const postMortem = { ...facts, kind, modifies, supersedes: [PAGE.older], contradicts: true };
  await seedPage(db, seeded(PAGE.postMortem, 'The March outage', { frontmatter: postMortem }));
  const hidden = { jdArea: '20-29', frontmatter: { ...facts, modifies } };
  await seedPage(db, seeded(PAGE.hidden, 'Audit of another area', hidden));
  return editor.email;
}

function documentOf(text: string): Document {
  return new JSDOM(text).window.document;
}

async function decisionListsItsLearnings(db: Database): Promise<void> {
  const email = await seedMemory(db);
  const shown = await getHtml(db, email, `/pages/${PAGE.decision}`);
  expect(shown.status).toBe(200);
  expect(await screenProblems(shown.text)).toEqual([]);
  const section = documentOf(shown.text).querySelector('main [data-learning-links]');
  const links = [...(section?.querySelectorAll('a') ?? [])];
  expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
    ['The March outage', `/pages/${PAGE.postMortem}`],
  ]);
  expect(section?.textContent).toContain('Post-mortem');
}

async function learningLinksItsDecisionAndMarksTheContradiction(db: Database): Promise<void> {
  const email = await seedMemory(db);
  const shown = await getHtml(db, email, `/pages/${PAGE.postMortem}`);
  expect(shown.status).toBe(200);
  expect(await screenProblems(shown.text)).toEqual([]);
  const view = documentOf(shown.text);
  const decisions = [...view.querySelectorAll('main [data-learning-links] a')];
  expect(decisions.map((link) => link.getAttribute('href'))).toEqual([`/pages/${PAGE.decision}`]);
  const marker = view.querySelector('main [data-contradiction]');
  expect(marker?.textContent).toContain('contradicts');
  expect(marker?.querySelector('a')?.getAttribute('href')).toBe(`/pages/${PAGE.older}`);
  const quiet = documentOf((await getHtml(db, email, `/pages/${PAGE.older}`)).text);
  expect(quiet.querySelector('main [data-contradiction]')).toBeNull();
}

describe.skipIf(!testServer)('PE-16 the decision and learning pages link each other', () => {
  it('PE-16 a decision page lists the learnings that modify it that the reader may read', () =>
    withAppDatabase(decisionListsItsLearnings));

  it('PE-8 a learning page links the decisions it modifies and marks a live contradiction', () =>
    withAppDatabase(learningLinksItsDecisionAndMarksTheContradiction));
});
