import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Principal } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { pageTopicLinks } from '@uw/db/schema';
import { seedPage } from '@uw/db/test-seed';
import { personWith } from '../../testing/collections.ts';
import { testServer, withAppDatabase } from '../../testing/postgres.ts';
import { AREA, CHANNEL, chatAt, chatConfig } from '../../testing/chat.ts';
import { linkTopic, pageTopicTarget, topicOfPage, unlinkTopic } from './topics.ts';

async function pageIn(db: Database, area = AREA): Promise<string> {
  const id = randomUUID();
  await seedPage(db, {
    id,
    type: 'project',
    status: 'active',
    jdArea: area,
    bodyMd: '',
    slug: `p-${id.slice(0, 8)}`,
    title: 'P',
  });
  return id;
}

function link(actor: Principal, pageId: string, topic: string, config = chatConfig) {
  return (db: Database) =>
    linkTopic(
      db,
      actor,
      { command: 'link_topic', requestId: randomUUID(), pageId, topic },
      { config, at: chatAt },
    );
}

async function provesRefusals(db: Database) {
  const ed = await personWith(db, 'ed', [{ role: 'editor', area: AREA }]);
  const first = await pageIn(db);
  const second = await pageIn(db);
  expect(await link(ed, first, 'Venue plans')(db)).toEqual({
    ok: true,
    link: { pageId: first, jdArea: AREA, channel: CHANNEL, topic: 'Venue plans' },
  });
  expect(await link(ed, second, 'uw-platform/uw-platform#1')(db)).toEqual({
    ok: false,
    reason: 'malformed_command',
  });
  expect(await link(ed, second, 'VENUE PLANS')(db)).toEqual({ ok: false, reason: 'topic_taken' });
  expect(await link(ed, first, 'Venue booking')(db)).toMatchObject({ ok: true });
  expect(await pageTopicTarget(db, CHANNEL.toUpperCase(), 'venue BOOKING')).toMatchObject({
    pageId: first,
  });
  expect(await pageTopicTarget(db, CHANNEL, 'Venue plans')).toBeNull();
  expect(await topicOfPage(db, first)).toMatchObject({ topic: 'Venue booking' });
  expect(await topicOfPage(db, second)).toBeNull();
}

async function provesAuthority(db: Database) {
  const reader = await personWith(db, 'rea', [{ role: 'viewer', area: AREA }]);
  const ed = await personWith(db, 'ed', [{ role: 'editor', area: '50-59' }]);
  const page = await pageIn(db);
  const unmapped = await pageIn(db, '50-59');
  expect(await link(reader, page, 'Venue')(db)).toEqual({ ok: false, reason: 'not_permitted' });
  expect(await link(ed, unmapped, 'Venue')(db)).toEqual({
    ok: false,
    reason: 'channel_not_mapped',
  });
  expect(await link(ed, unmapped, 'Venue', null)(db)).toEqual({ ok: false, reason: 'not_wired' });
}

async function provesUnlink(db: Database) {
  const ed = await personWith(db, 'ed', [{ role: 'editor', area: AREA }]);
  const page = await pageIn(db);
  await link(ed, page, 'Venue plans')(db);
  const command = { command: 'unlink_topic' as const, requestId: randomUUID(), pageId: page };
  expect(await unlinkTopic(db, ed, command, { at: chatAt })).toEqual({ ok: true });
  expect(await db.select().from(pageTopicLinks).where(eq(pageTopicLinks.pageId, page))).toEqual([]);
}

describe.skipIf(!testServer)('a page links to one Zulip topic in its area channel', () => {
  it('CM-1 link_topic refuses a topic with a slash or a taken topic', () =>
    withAppDatabase(provesRefusals));
  it('needs write on the page area and a mapped channel', () => withAppDatabase(provesAuthority));
  it('unlink_topic removes the link', () => withAppDatabase(provesUnlink));
});
