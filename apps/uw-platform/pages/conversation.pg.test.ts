import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Principal } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { pageComments } from '@uw/db/schema';
import { seedPage } from '@uw/db/test-seed';
import { collectionsAt, personWith } from '../testing/collections.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { addComment, turnsOf } from './comments.ts';

const AREA = '80-89';
const ZULIP_MESSAGE = 4_812_331;

async function pageIn(db: Database): Promise<string> {
  const id = randomUUID();
  await seedPage(db, {
    id,
    type: 'project',
    jdArea: AREA,
    slug: `project-${id.slice(0, 8)}`,
    title: 'Project',
    bodyMd: '',
    status: 'active',
  });
  return id;
}

function comment(pageId: string, bodyMd: string) {
  return {
    command: 'comment_page',
    requestId: randomUUID(),
    commentId: randomUUID(),
    pageId,
    bodyMd,
    quote: null,
  } as const;
}

function minutes(n: number): Date {
  return new Date(collectionsAt.getTime() + n * 60_000);
}

async function provesZulipIdempotent(db: Database) {
  const ed = await personWith(db, 'ed', [{ role: 'editor', area: AREA }]);
  const pageId = await pageIn(db);
  const fromZulip = { via: 'zulip', zulipMessageId: ZULIP_MESSAGE } as const;
  const first = comment(pageId, 'Can we move this to Friday?');
  expect(await addComment(db, ed, first, collectionsAt, fromZulip)).toEqual({ ok: true });
  const retry = comment(pageId, 'Can we move this to Friday?');
  expect(await addComment(db, ed, retry, minutes(1), fromZulip)).toEqual({ ok: true });
  const rows = await db.select().from(pageComments).where(eq(pageComments.pageId, pageId));
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    id: first.commentId,
    via: 'zulip',
    zulipMessageId: ZULIP_MESSAGE,
  });
}

async function threeTurns(db: Database, ed: Principal, pageId: string) {
  await addComment(db, ed, comment(pageId, 'one'), minutes(1));
  await addComment(db, ed, comment(pageId, 'two'), minutes(2), {
    via: 'mcp',
    zulipMessageId: null,
  });
  await addComment(db, ed, comment(pageId, 'three'), minutes(3), {
    via: 'zulip',
    zulipMessageId: ZULIP_MESSAGE,
  });
}

async function provesTurnsPage(db: Database) {
  const ed = await personWith(db, 'ed', [{ role: 'editor', area: AREA }]);
  const outsider = await personWith(db, 'out', [{ role: 'editor', area: '30-39' }]);
  const pageId = await pageIn(db);
  await threeTurns(db, ed, pageId);
  const first = await turnsOf(db, ed, { pageId, after: null, limit: 2 }, minutes(4));
  expect(first?.turns.map((turn) => [turn.bodyMd, turn.via])).toEqual([
    ['one', 'web'],
    ['two', 'mcp'],
  ]);
  expect(first?.turns[0]).toMatchObject({ author: ed.identity, at: minutes(1).toISOString() });
  const after = first?.next ?? null;
  expect(after).not.toBeNull();
  const rest = await turnsOf(db, ed, { pageId, after, limit: 2 }, minutes(4));
  expect(rest).toMatchObject({ turns: [{ bodyMd: 'three', via: 'zulip' }], next: null });
  expect(await turnsOf(db, outsider, { pageId, after: null, limit: 2 }, minutes(4))).toBeNull();
}

describe.skipIf(!testServer)('D8 a page conversation is its comments, from any surface', () => {
  it('a comment from zulip is idempotent on its message id', () =>
    withAppDatabase(provesZulipIdempotent));
  it('CM-20 pages the turns in order with their surface and hides them from non-readers', () =>
    withAppDatabase(provesTurnsPage));
});
