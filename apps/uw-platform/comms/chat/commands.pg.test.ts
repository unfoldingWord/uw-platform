import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Principal } from '@uw/contracts';
import { ingestPrincipal } from '@uw/core/principal';
import type { Database } from '@uw/db/client';
import {
  chatFilings,
  pageComments,
  pageReviewSets,
  pages,
  people,
  taskOrigins,
  tasks,
} from '@uw/db/schema';
import { personWith } from '../../testing/collections.ts';
import { testServer, withAppDatabase } from '../../testing/postgres.ts';
import { AREA, deliverChat, linkedPage, type LinkedPage } from '../../testing/chat.ts';

const BOT = '@**Platform Bot**';

async function editorIn(db: Database, name = 'ed'): Promise<Principal> {
  return personWith(db, name, [{ role: 'editor', area: AREA }]);
}

function emailOf(actor: Principal): string {
  return actor.email ?? '';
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

async function say(db: Database, page: LinkedPage, sender: Principal, content: string) {
  return deliverChat(
    db,
    { subject: page.topic, sender_email: emailOf(sender), content },
    ingestPrincipal(),
  );
}

async function provesSuggestionsFiled(db: Database) {
  const ed = await editorIn(db);
  const ana = await editorIn(db, 'ana');
  await db
    .update(people)
    .set({ displayName: 'Ana Lima' })
    .where(eq(people.email, emailOf(ana)));
  const page = await linkedPage(db);
  const task = await say(db, page, ed, `${BOT} task Book the venue @**Ana Lima** due 2026-12-01`);
  const filed = await filingOf(db, task.messageId);
  expect(filed).toMatchObject({ outcome: 'filed', word: 'task', pageId: page.pageId });
  const [row] = await db
    .select()
    .from(tasks)
    .where(eq(tasks.id, filed?.createdTaskId ?? ''));
  expect(row).toMatchObject({
    status: 'suggested',
    title: 'Book the venue',
    pageId: page.pageId,
    due: '2026-12-01',
    assignees: [ana.personId],
  });
  const [origin] = await db
    .select()
    .from(taskOrigins)
    .where(eq(taskOrigins.taskId, row?.id ?? ''));
  expect(origin).toMatchObject({ origin: 'chat', zulipMessageId: task.messageId });
  for (const [word, kind] of [
    ['intake', 'request'],
    ['idea', 'idea'],
  ] as const) {
    const sent = await say(db, page, ed, `${BOT} ${word} A shared drive for partners`);
    const pageId = (await filingOf(db, sent.messageId))?.createdPageId ?? '';
    const [intake] = await db.select().from(pages).where(eq(pages.id, pageId));
    expect(intake).toMatchObject({ type: 'intake', status: 'suggested', parentId: page.pageId });
    expect(intake?.frontmatter).toMatchObject({ kind, filedVia: 'chat', entity: page.pageId });
  }
}

async function provesNotEditorRefused(db: Database) {
  const reader = await personWith(db, 'rea', [{ role: 'viewer', area: AREA }]);
  const page = await linkedPage(db);
  const sent = await say(db, page, reader, `${BOT} task Book the venue`);
  expect(await filingOf(db, sent.messageId)).toMatchObject({
    outcome: 'refused',
    refusalReason: 'not_permitted',
    createdTaskId: null,
  });
  expect(sent.notices.map((notice) => notice.sentence)).toEqual(['refused_not_editor']);
}

async function provesDecisionCaptured(db: Database) {
  const ed = await editorIn(db);
  const open = await linkedPage(db, { bodyMd: '# Venue\n\n## Decisions\n\n- Book early\n' });
  const sent = await say(db, open, ed, `${BOT} decision Meet on Fridays`);
  expect(await bodyOf(db, open.pageId)).toBe(
    '# Venue\n\n## Decisions\n\n- Book early\n- Meet on Fridays\n',
  );
  expect(await filingOf(db, sent.messageId)).toMatchObject({ outcome: 'captured' });
  const gated = await linkedPage(db, { type: 'charter', bodyMd: '# Charter\n' });
  const proposed = await say(db, gated, ed, `${BOT} decision Meet on Fridays`);
  const filing = await filingOf(db, proposed.messageId);
  expect(filing).toMatchObject({ outcome: 'review_set' });
  expect(await bodyOf(db, gated.pageId)).toBe('# Charter\n');
  const [set] = await db
    .select()
    .from(pageReviewSets)
    .where(eq(pageReviewSets.id, filing?.reviewSetId ?? ''));
  expect(set).toMatchObject({ pageId: gated.pageId, status: 'pending' });
  expect(proposed.notices.map((notice) => notice.sentence)).toEqual(['capture_suggested']);
}

async function provesActionFilesAndCaptures(db: Database) {
  const ed = await editorIn(db);
  const page = await linkedPage(db);
  const sent = await say(db, page, ed, `${BOT} action Call the venue`);
  const filing = await filingOf(db, sent.messageId);
  expect(filing).toMatchObject({ outcome: 'filed', word: 'action' });
  const [task] = await db
    .select()
    .from(tasks)
    .where(eq(tasks.id, filing?.createdTaskId ?? ''));
  expect(task).toMatchObject({ status: 'suggested', title: 'Call the venue' });
  expect(await bodyOf(db, page.pageId)).toBe('# Venue\n\n## Action items\n\n- Call the venue\n');
}

async function provesReplay(db: Database) {
  const ed = await editorIn(db);
  const page = await linkedPage(db);
  const first = await say(db, page, ed, `${BOT} task Book the venue`);
  const again = await deliverChat(
    db,
    {
      id: first.messageId,
      subject: page.topic,
      sender_email: emailOf(ed),
      content: `${BOT} task Book the venue`,
    },
    ingestPrincipal(),
  );
  expect(again.outcomes).toEqual(['chat_filing_replayed']);
  expect(again.notices).toEqual([]);
  const [count] = await db.execute<{ n: number }>(
    sql`SELECT count(*)::int AS n FROM tasks WHERE page_id = ${page.pageId}`,
  );
  expect(count?.n).toBe(1);
}

async function provesFixedReplies(db: Database) {
  const ed = await editorIn(db);
  const page = await linkedPage(db);
  const secret = 'Book the venue with card 4111';
  const sent = await say(db, page, ed, `${BOT} task ${secret}`);
  const help = await say(db, page, ed, `${BOT} help`);
  expect([...sent.notices, ...help.notices]).toEqual([
    expect.objectContaining({ sentence: 'filed_task', path: `/pages/${page.pageId}` }),
    expect.objectContaining({ sentence: 'help', topic: page.topic, jdArea: AREA }),
  ]);
  expect(JSON.stringify([sent, help])).not.toContain('4111');
}

async function provesOtherMentionIsATurn(db: Database) {
  const ed = await editorIn(db);
  const page = await linkedPage(db);
  const sent = await say(db, page, ed, `@**Ana Lima** task Book the venue ${BOT}`);
  expect(await filingOf(db, sent.messageId)).toBeUndefined();
  const [count] = await db.execute<{ n: number }>(
    sql`SELECT count(*)::int AS n FROM tasks WHERE page_id = ${page.pageId}`,
  );
  expect(count?.n).toBe(0);
  expect(sent.outcomes).toContain('conversation_turn_recorded');
  const [turn] = await db.select().from(pageComments).where(eq(pageComments.pageId, page.pageId));
  expect(turn?.bodyMd.startsWith('@**Ana Lima**')).toBe(true);
}

describe.skipIf(!testServer)('chat words file suggestions from a page-linked topic', () => {
  it('CM-3 task, intake and idea file suggestions linked to the topic page', () =>
    withAppDatabase(provesSuggestionsFiled));
  it('a sender without edit is refused', () => withAppDatabase(provesNotEditorRefused));
  it('CM-5 decision appends on an open page and proposes a review set on a gated page', () =>
    withAppDatabase(provesDecisionCaptured));
  it('action files a task and captures the line', () =>
    withAppDatabase(provesActionFilesAndCaptures));
  it('a retried message replays its filing', () => withAppDatabase(provesReplay));
  it('replies are fixed sentences and never echo text', () => withAppDatabase(provesFixedReplies));
  it("a word after another person's mention files nothing and stays a conversation turn", () =>
    withAppDatabase(provesOtherMentionIsATurn));
});
