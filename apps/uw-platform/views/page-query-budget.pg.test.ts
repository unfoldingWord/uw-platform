import { describe, expect, it } from 'vitest';
import { createClient, type Database } from '@uw/db/client';
import { testServer, withMigratedDatabase } from '@uw/db/test-database';
import { queryCounter, type DatabaseStats } from '../database.ts';
import { person } from '../testing/commands.ts';
import { fileKnowledge } from '../testing/knowledge.ts';
import { slowPostgres } from '../testing/slow-postgres.ts';
import { getHtml } from '../testing/views.ts';
import { pagePath } from './parts/paths.ts';

const WHOLE_PAGE_QUERIES = 35;
const MAIN_FRAGMENT_QUERIES = 20;
const REPLY_DELAY_MS = 40;
const WHOLE_PAGE_REPLIES = 28;
const MAIN_FRAGMENT_REPLIES = 20;
const FRAGMENT = { 'x-uw-fragment': 'main' };

type Seeded = { readonly email: string; readonly path: string };

async function seeded(db: Database): Promise<Seeded> {
  const editor = await person(db, 'budget-editor', 'editor', '00-09');
  const parent = await fileKnowledge(db, editor.email, '01', { title: '01.40 Parent' });
  const shown = await fileKnowledge(db, editor.email, '01', {
    title: '01.47 Security Guidelines',
    parentId: parent.pageId,
    bodyMd: `## Rules\n\nSee [the parent](${pagePath(parent.pageId)}).\n\n## Travel\n\nAsk first.`,
  });
  for (const title of ['01.48 First child', '01.49 Second child']) {
    await fileKnowledge(db, editor.email, '01', {
      title,
      parentId: shown.pageId,
      bodyMd: `Under [the guidelines](${pagePath(shown.pageId)}).`,
    });
  }
  return { email: editor.email, path: pagePath(shown.pageId) };
}

async function costOf(
  db: Database,
  stats: () => DatabaseStats,
  world: Seeded,
  headers: Readonly<Record<string, string>>,
): Promise<number> {
  const before = stats().queries;
  const page = await getHtml(db, world.email, world.path, headers);
  expect(page.status).toBe(200);
  expect(page.text).toContain('01.48 First child');
  return stats().queries - before;
}

async function withWorld(work: (target: string, world: Seeded) => Promise<void>): Promise<void> {
  await withMigratedDatabase(testServer ?? '', async (target) => {
    const db = createClient(target);
    try {
      const world = await seeded(db);
      await getHtml(db, world.email, world.path);
      await work(target, world);
    } finally {
      await db.$client.end();
    }
  });
}

async function countedLoads(target: string, world: Seeded) {
  const counter = queryCounter();
  const db = createClient(target, counter.count);
  try {
    return {
      whole: await costOf(db, counter.stats, world, {}),
      fragment: await costOf(db, counter.stats, world, FRAGMENT),
    };
  } finally {
    await db.$client.end();
  }
}

async function repliesWaited(
  db: Database,
  world: Seeded,
  headers: Readonly<Record<string, string>>,
): Promise<number> {
  const started = performance.now();
  const page = await getHtml(db, world.email, world.path, headers);
  expect(page.status).toBe(200);
  return Math.round((performance.now() - started) / REPLY_DELAY_MS);
}

async function sequentialReplies(target: string, world: Seeded) {
  const slow = await slowPostgres(target, REPLY_DELAY_MS);
  const db = createClient(slow.url);
  try {
    await getHtml(db, world.email, world.path);
    return {
      whole: await repliesWaited(db, world, {}),
      fragment: await repliesWaited(db, world, FRAGMENT),
    };
  } finally {
    await db.$client.end();
    await slow.close();
  }
}

describe.skipIf(testServer === undefined)('the database cost of a knowledge page', () => {
  it('reads each fact of the page once and skips the sidebar on a main fragment', async () => {
    await withWorld(async (target, world) => {
      const cost = await countedLoads(target, world);
      expect(cost.whole, `whole page: ${String(cost.whole)} queries`).toBeLessThanOrEqual(
        WHOLE_PAGE_QUERIES,
      );
      expect(cost.fragment, `main fragment: ${String(cost.fragment)} queries`).toBeLessThanOrEqual(
        MAIN_FRAGMENT_QUERIES,
      );
    });
  }, 120_000);

  it('waits on the database for only a short chain of replies, not one per read', async () => {
    await withWorld(async (target, world) => {
      const replies = await sequentialReplies(target, world);
      expect(replies.whole, `whole page: ${String(replies.whole)} replies`).toBeLessThanOrEqual(
        WHOLE_PAGE_REPLIES,
      );
      expect(
        replies.fragment,
        `main fragment: ${String(replies.fragment)} replies`,
      ).toBeLessThanOrEqual(MAIN_FRAGMENT_REPLIES);
    });
  }, 120_000);
});
