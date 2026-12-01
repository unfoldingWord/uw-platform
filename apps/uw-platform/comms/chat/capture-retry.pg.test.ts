import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Principal } from '@uw/contracts';
import { ingestPrincipal } from '@uw/core/principal';
import type { Database } from '@uw/db/client';
import { chatFilings, pages } from '@uw/db/schema';
import { readPage, updatePage } from '../../pages/store.ts';
import { personWith } from '../../testing/collections.ts';
import { testServer, withAppDatabase } from '../../testing/postgres.ts';
import { AREA, chatAt, deliverChat, linkedPage, type LinkedPage } from '../../testing/chat.ts';
import { hookedDatabase, type DatabaseHooks } from '../testing/hooked-database.ts';

const BOT = '@**Platform Bot**';
const LINE = '## Action items\n\n- Call the venue';

async function editorIn(db: Database, name: string): Promise<Principal> {
  return personWith(db, name, [{ role: 'editor', area: AREA }]);
}

async function filingOf(db: Database, messageId: number) {
  const [row] = await db
    .select()
    .from(chatFilings)
    .where(eq(chatFilings.zulipMessageId, messageId));
  return row;
}

async function bodyOf(db: Database, pageId: string): Promise<string> {
  const [row] = await db.select({ bodyMd: pages.bodyMd }).from(pages).where(eq(pages.id, pageId));
  return row?.bodyMd ?? '';
}

async function tasksOn(db: Database, pageId: string): Promise<number> {
  const [row] = await db.execute<{ n: number }>(
    sql`SELECT count(*)::int AS n FROM tasks WHERE page_id = ${pageId}`,
  );
  return row?.n ?? 0;
}

async function moved(db: Database, mover: Principal, pageId: string): Promise<void> {
  const page = await readPage(db, mover, pageId, chatAt);
  if (page === null) throw new Error('the mover reads the page');
  const saved = await updatePage(
    db,
    mover,
    {
      command: 'update_page',
      requestId: randomUUID(),
      pageId,
      expectedVersion: page.version,
      slug: page.slug,
      title: page.title,
      parentId: page.parentId,
      frontmatter: page.frontmatter,
      bodyMd: `${page.bodyMd}\nMoved.`,
      status: page.status,
    },
    randomUUID(),
    chatAt,
  );
  if (!saved.ok) throw new Error(`the mover edits the page: ${saved.reason}`);
}

function onceTaskFiled(db: Database, page: LinkedPage, run: () => Promise<void>): DatabaseHooks {
  return {
    beforeEachTransaction: async () => {
      if ((await tasksOn(db, page.pageId)) > 0) await run();
    },
  };
}

function say(db: Database, page: LinkedPage, sender: Principal, content: string, id?: number) {
  const message = { subject: page.topic, sender_email: sender.email ?? '', content };
  return deliverChat(db, id === undefined ? message : { ...message, id }, ingestPrincipal());
}

async function provesActionKeepsItsLine(db: Database) {
  const ed = await editorIn(db, 'ed');
  const mover = await editorIn(db, 'mover');
  const page = await linkedPage(db);
  let bumps = 0;
  const hooks = onceTaskFiled(db, page, async () => {
    if (bumps > 0) return;
    bumps += 1;
    await moved(db, mover, page.pageId);
  });
  const sent = await say(hookedDatabase(db, hooks), page, ed, `${BOT} action Call the venue`);
  const body = await bodyOf(db, page.pageId);
  expect(body).toContain('Moved.');
  expect(body).toContain(LINE);
  const filing = await filingOf(db, sent.messageId);
  expect(filing).toMatchObject({ outcome: 'filed', word: 'action' });
  expect(filing?.createdTaskId).not.toBeNull();
  expect(sent.notices.map((notice) => notice.sentence)).toEqual(['filed_task']);
}

async function provesStaleCaptureRetriedByQueue(db: Database) {
  const ed = await editorIn(db, 'ed');
  const mover = await editorIn(db, 'mover');
  const page = await linkedPage(db);
  const hooks = onceTaskFiled(db, page, () => moved(db, mover, page.pageId));
  const content = `${BOT} action Call the venue`;
  const hooked = hookedDatabase(db, hooks);
  await expect(say(hooked, page, ed, content, 9_800_001)).rejects.toThrow();
  expect(await filingOf(db, 9_800_001)).toBeUndefined();
  const again = await say(db, page, ed, content, 9_800_001);
  expect(await tasksOn(db, page.pageId)).toBe(1);
  const body = await bodyOf(db, page.pageId);
  expect(body.split('- Call the venue')).toHaveLength(2);
  expect(await filingOf(db, 9_800_001)).toMatchObject({ outcome: 'filed', word: 'action' });
  expect(again.notices.map((notice) => notice.sentence)).toEqual(['filed_task']);
}

async function provesRefusedCaptureSaysSo(db: Database) {
  const ed = await editorIn(db, 'ed');
  const page = await linkedPage(db);
  const hooks = onceTaskFiled(db, page, async () => {
    await db.execute(sql`UPDATE pages SET jd_area = '20-29' WHERE id = ${page.pageId}`);
  });
  const sent = await say(hookedDatabase(db, hooks), page, ed, `${BOT} action Call the venue`);
  const filing = await filingOf(db, sent.messageId);
  expect(filing).toMatchObject({ outcome: 'filed', refusalReason: null });
  expect(filing?.createdTaskId).not.toBeNull();
  expect(await bodyOf(db, page.pageId)).not.toContain('Call the venue');
  expect(sent.notices.map((notice) => notice.sentence)).toEqual([
    'filed_task',
    'refused_not_editor',
  ]);
}

async function provesDecisionKeepsItsLine(db: Database) {
  const ed = await editorIn(db, 'ed');
  const mover = await editorIn(db, 'mover');
  const page = await linkedPage(db);
  const afterTopicLookup = 1;
  const hooks = {
    beforeEachTransaction: async (index: number) => {
      if (index === afterTopicLookup) await moved(db, mover, page.pageId);
    },
  };
  const sent = await say(hookedDatabase(db, hooks), page, ed, `${BOT} decision Meet on Fridays`);
  const body = await bodyOf(db, page.pageId);
  expect(body).toContain('Moved.');
  expect(body).toContain('## Decisions\n\n- Meet on Fridays');
  expect(await filingOf(db, sent.messageId)).toMatchObject({ outcome: 'captured' });
  expect(sent.notices.map((notice) => notice.sentence)).toEqual(['captured']);
}

describe.skipIf(!testServer)('a chat capture that loses a race or is refused', () => {
  it('action keeps its line when the page moves between read and write', () =>
    withAppDatabase(provesActionKeepsItsLine));
  it('a capture that stays stale is retried by the queue and not recorded', () =>
    withAppDatabase(provesStaleCaptureRetriedByQueue));
  it('an action whose capture is refused files the task and says so', () =>
    withAppDatabase(provesRefusedCaptureSaysSo));
  it('decision keeps its line when the page moves between read and write', () =>
    withAppDatabase(provesDecisionKeepsItsLine));
});
