import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import type { Database } from '@uw/db/client';
import { seedPage } from '@uw/db/test-seed';
import type { Clock } from '@uw/harness';
import { boardWorld, type BoardWorld } from '../testing/board-world.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { screenProblems } from '../testing/screen-checks.ts';
import { getHtml } from '../testing/views.ts';
import { itemPath, pagePath } from './parts/paths.ts';

const clock: Clock = { now: () => new Date('2026-10-02T09:00:00.000Z') };
const PAGE = {
  ledger: '00000000-0000-4000-8000-00000000e1d1',
  settled: '00000000-0000-4000-8000-00000000e1d2',
  source: '00000000-0000-4000-8000-00000000e1d3',
  hidden: '00000000-0000-4000-8000-00000000e1d4',
  learning: '00000000-0000-4000-8000-00000000e1d5',
  skill: '00000000-0000-4000-8000-00000000e1d6',
  decision: '00000000-0000-4000-8000-00000000e1d7',
};

type Ledger = { readonly world: BoardWorld; readonly confirmer: string };

function entry(id: string, label: string, source: string, confirmedBy: string | null = null) {
  return {
    id,
    statement: `The ${id} statement`,
    label,
    source,
    confirmed_by: confirmedBy,
    as_of: '2026-09-30',
  };
}

async function seedSources(db: Database): Promise<void> {
  const base = { status: 'active', bodyMd: 'Body.', frontmatter: {} } as const;
  await seedPage(db, {
    ...base,
    id: PAGE.source,
    type: 'knowledge',
    jdArea: '80-89',
    slug: 'ledger-source',
    title: 'The icon brief',
    frontmatter: { jd_category: '81' },
  });
  await seedPage(db, {
    ...base,
    id: PAGE.hidden,
    type: 'knowledge',
    jdArea: '20-29',
    slug: 'ledger-hidden',
    title: 'A finance note',
    frontmatter: { jd_category: '21' },
  });
}

async function seedLedgers(world: BoardWorld): Promise<Ledger> {
  await seedSources(world.db);
  const confirmer = world.rowan.identity;
  const entries = [
    entry('seen', 'observed', `page:${PAGE.source}`),
    entry('agreed', 'confirmed', 'requester', confirmer),
    entry('guessed', 'inferred', `item:${world.unheld}`),
    entry('taken', 'assumed', `page:${PAGE.hidden}`),
    entry('open', 'unknown', 'requester'),
  ];
  const ledger = {
    type: 'evidence_ledger',
    status: 'draft',
    jdArea: '80-89',
    bodyMd: '',
  } as const;
  await seedPage(world.db, {
    ...ledger,
    id: PAGE.ledger,
    slug: 'ledger-open',
    title: 'Evidence for the icon',
    frontmatter: { subject: { item: world.unheld, page: PAGE.source }, entries },
  });
  await seedPage(world.db, {
    ...ledger,
    id: PAGE.settled,
    slug: 'ledger-settled',
    title: 'Evidence for the copy',
    frontmatter: { subject: { item: null, page: PAGE.hidden }, entries: entries.slice(0, 2) },
  });
  return { world, confirmer };
}

async function withLedger(work: (ledger: Ledger) => Promise<void>): Promise<void> {
  await withAppDatabase(async (db: Database) =>
    work(await seedLedgers(await boardWorld(db, clock))),
  );
}

async function documentOf(world: BoardWorld, pageId: string, email = world.rowanEmail) {
  const page = await getHtml(world.db, email, pagePath(pageId), {}, clock);
  expect(page.status).toBe(200);
  expect(await screenProblems(page.text)).toEqual([]);
  return new JSDOM(page.text).window.document;
}

function rowsOf(document: Document): readonly (readonly string[])[] {
  return [...document.querySelectorAll('main [data-ledger-entries] tbody tr')].map((row) =>
    [...row.querySelectorAll('td')].map((cell) => (cell.textContent ?? '').trim()),
  );
}

function linksOf(scope: Element | null | undefined): readonly (readonly [string, string])[] {
  return [...(scope?.querySelectorAll('a') ?? [])].map(
    (link) => [(link.textContent ?? '').trim(), link.getAttribute('href') ?? ''] as const,
  );
}

async function ledgerShown({ world }: Ledger): Promise<void> {
  const document = await documentOf(world, PAGE.ledger);
  const subject = document.querySelector('main [data-ledger-subject]');
  expect(linksOf(subject)).toEqual([
    ['Draw the icon', itemPath(world.harnessId, world.unheld)],
    ['The icon brief', pagePath(PAGE.source)],
  ]);
  const table = document.querySelector('main [data-ledger-entries] table');
  expect(table?.closest('.overflow-x-auto')).not.toBeNull();
  const rows = rowsOf(document);
  expect(rows.map((row) => row.slice(0, 3))).toEqual([
    ['The seen statement', 'Observed', 'The icon brief'],
    ['The agreed statement', 'Confirmed', 'Requester'],
    ['The guessed statement', 'Inferred', 'Draw the icon'],
    ['The taken statement', 'Assumed', 'A finance note'],
    ['The open statement', 'Unknown', 'Requester'],
  ]);
  expect(rows.map((row) => row[4])).toEqual(Array.from({ length: 5 }, () => '2026-09-30'));
  expect(rows[1]?.[3]).not.toBe('');
  expect(rows[1]?.[3]).not.toContain('human:');
  const unknown = document.querySelector(
    'main [data-ledger-entries] [data-ledger-label="unknown"]',
  );
  expect(unknown?.textContent?.trim()).toBe('Unknown');
  expect(document.querySelector('main [data-ledger-settled]')?.textContent).toContain(
    'Not settled: 1 entry is unknown',
  );
}

async function viewerSeesWhatTheyMayRead({ world }: Ledger): Promise<void> {
  const document = await documentOf(world, PAGE.ledger, world.viewer.email);
  const rows = rowsOf(document);
  expect(rows[3]?.[2]).toBe('A record you cannot read');
  const sources = document.querySelector('main [data-ledger-entries]');
  expect(linksOf(sources).map(([, href]) => href)).not.toContain(pagePath(PAGE.hidden));
  const settled = await documentOf(world, PAGE.settled, world.viewer.email);
  expect(linksOf(settled.querySelector('main [data-ledger-subject]'))).toEqual([]);
  expect(settled.querySelector('main [data-ledger-subject]')?.textContent).toContain(
    'A record you cannot read',
  );
  expect(settled.querySelector('main [data-ledger-settled]')?.textContent).toContain(
    'Settled: no entry is unknown',
  );
}

async function kindNamed({ world }: Ledger): Promise<void> {
  const document = await documentOf(world, PAGE.ledger);
  const eyebrow = document.querySelector('main h1')?.previousElementSibling?.textContent;
  expect(eyebrow?.trim()).toBe('Evidence ledger');
  expect(document.body.textContent).not.toContain('evidence_ledger');
  const crumbs = linksOf(document.querySelector('nav[aria-label="Breadcrumb"]'));
  expect(crumbs[0]).toEqual(['Agent Queues', '/agent-queues']);
}

async function seedMemory(db: Database): Promise<void> {
  const memory = { status: 'active', jdArea: '80-89', bodyMd: 'Body.' } as const;
  const facts = { confidence: 'confirmed', as_of: '2026-09-01', review_by: null, supersedes: [] };
  await seedPage(db, {
    ...memory,
    id: PAGE.learning,
    type: 'learning',
    slug: 'memory-crumbs-learning',
    title: 'Small queues move',
    frontmatter: facts,
  });
  await seedPage(db, {
    ...memory,
    id: PAGE.decision,
    type: 'decision',
    slug: 'memory-crumbs-decision',
    title: 'One queue per team',
    bodyMd: '## Context\nC.\n## Decision\nD.\n## Consequences\nQ.',
    frontmatter: { decided_on: '2026-09-01' },
  });
  await seedPage(db, {
    ...memory,
    id: PAGE.skill,
    type: 'skill',
    slug: 'memory-crumbs-skill',
    title: 'Draw icons',
    bodyMd: '---\nname: draw-icons\ndescription: Draws icons.\n---\nDraw.',
    frontmatter: { name: 'draw-icons', description: 'Draws icons.' },
  });
}

async function memorySitsInTheWiki({ world }: Ledger): Promise<void> {
  await seedMemory(world.db);
  for (const pageId of [PAGE.learning, PAGE.decision, PAGE.skill]) {
    const document = await documentOf(world, pageId);
    const crumbs = linksOf(document.querySelector('nav[aria-label="Breadcrumb"]'));
    expect([pageId, crumbs[0]]).toEqual([pageId, ['Pages & Wiki', '/wiki']]);
  }
}

describe.skipIf(!testServer)('the evidence ledger page', () => {
  it('PE-19 shows the subject, each entry with its label, source, confirmer and date, and whether it is settled', () =>
    withLedger(ledgerShown));

  it('PE-19 links only the records the reader may read and names the rest without a title', () =>
    withLedger(viewerSeesWhatTheyMayRead));

  it('names its kind in words and sits under Agent Queues beside the items it serves', () =>
    withLedger(kindNamed));

  it('learning, decision and skill pages all sit under Pages & Wiki', () =>
    withLedger(memorySitsInTheWiki));
});
