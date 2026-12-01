import { and, eq, ne, sql } from 'drizzle-orm';
import {
  commsCommandSchemas,
  jdAreaSchema,
  type CommsCommandOf,
  type ErrorReason,
  type JdArea,
} from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import { advisoryLock, pageTopicsKey } from '@uw/db/advisory-locks';
import type { Database, Executor, Transaction } from '@uw/db/client';
import { pageTopicLinks } from '@uw/db/schema';
import type { ZulipConfig } from '../../notify/zulip/config.ts';
import { readPage } from '../../pages/store.ts';

export type TopicLink = {
  readonly pageId: string;
  readonly jdArea: JdArea;
  readonly channel: string;
  readonly topic: string;
};

export type TopicOutcome =
  | { readonly ok: true; readonly link: TopicLink }
  | { readonly ok: false; readonly reason: ErrorReason };

type Unlinked = { readonly ok: true } | { readonly ok: false; readonly reason: ErrorReason };

type Linking = { readonly config: ZulipConfig | null; readonly at: Date };

function linkOf(row: typeof pageTopicLinks.$inferSelect): TopicLink {
  return {
    pageId: row.pageId,
    jdArea: jdAreaSchema.parse(row.jdArea),
    channel: row.channel,
    topic: row.topic,
  };
}

function sameTopic(channel: string, topic: string) {
  return and(
    eq(sql`lower(${pageTopicLinks.channel})`, channel.toLowerCase()),
    eq(sql`lower(${pageTopicLinks.topic})`, topic.toLowerCase()),
  );
}

export async function pageTopicTarget(
  db: Executor,
  channel: string,
  topic: string,
): Promise<TopicLink | null> {
  const [row] = await db.select().from(pageTopicLinks).where(sameTopic(channel, topic)).limit(1);
  return row === undefined ? null : linkOf(row);
}

export async function topicOfPage(db: Executor, pageId: string): Promise<TopicLink | null> {
  const [row] = await db.select().from(pageTopicLinks).where(eq(pageTopicLinks.pageId, pageId));
  return row === undefined ? null : linkOf(row);
}

type Writable =
  | { readonly ok: true; readonly area: JdArea }
  | { readonly ok: false; readonly reason: ErrorReason };

async function writableArea(
  tx: Executor,
  actor: Principal,
  pageId: string,
  at: Date,
): Promise<Writable> {
  const page = await readPage(tx, actor, pageId, at);
  if (page === null) return { ok: false, reason: 'page_not_found' };
  if (!can(actor, 'write', { kind: 'area', area: page.jdArea }, at)) {
    return { ok: false, reason: 'not_permitted' };
  }
  return { ok: true, area: jdAreaSchema.parse(page.jdArea) };
}

type Channel =
  | { readonly ok: true; readonly channel: string }
  | { readonly ok: false; readonly reason: ErrorReason };

function channelFor(config: ZulipConfig | null, area: JdArea): Channel {
  if (config === null) return { ok: false, reason: 'not_wired' };
  const channel = config.channels.get(area);
  return channel === undefined
    ? { ok: false, reason: 'channel_not_mapped' }
    : { ok: true, channel };
}

async function claim(tx: Transaction, actor: Principal, link: TopicLink, at: Date) {
  await tx.execute(advisoryLock(pageTopicsKey(link.channel)));
  const [taken] = await tx
    .select({ pageId: pageTopicLinks.pageId })
    .from(pageTopicLinks)
    .where(and(sameTopic(link.channel, link.topic), ne(pageTopicLinks.pageId, link.pageId)));
  if (taken !== undefined) return false;
  const row = { ...link, linkedBy: actor.identity, linkedAt: at };
  await tx
    .insert(pageTopicLinks)
    .values(row)
    .onConflictDoUpdate({ target: pageTopicLinks.pageId, set: row });
  return true;
}

async function linkIn(
  tx: Transaction,
  actor: Principal,
  command: CommsCommandOf<'link_topic'>,
  linking: Linking,
): Promise<TopicOutcome> {
  const writable = await writableArea(tx, actor, command.pageId, linking.at);
  if (!writable.ok) return writable;
  const mapped = channelFor(linking.config, writable.area);
  if (!mapped.ok) return mapped;
  const link = {
    pageId: command.pageId,
    jdArea: writable.area,
    channel: mapped.channel,
    topic: command.topic,
  };
  const claimed = await claim(tx, actor, link, linking.at);
  return claimed ? { ok: true, link } : { ok: false, reason: 'topic_taken' };
}

export async function linkTopic(
  db: Database,
  actor: Principal,
  raw: CommsCommandOf<'link_topic'>,
  linking: Linking,
): Promise<TopicOutcome> {
  const command = commsCommandSchemas.link_topic.safeParse(raw);
  if (!command.success) return { ok: false, reason: 'malformed_command' };
  return db.transaction((tx) => linkIn(tx, actor, command.data, linking));
}

export async function unlinkTopic(
  db: Database,
  actor: Principal,
  raw: CommsCommandOf<'unlink_topic'>,
  unlinking: { readonly at: Date },
): Promise<Unlinked> {
  const command = commsCommandSchemas.unlink_topic.safeParse(raw);
  if (!command.success) return { ok: false, reason: 'malformed_command' };
  const writable = await writableArea(db, actor, command.data.pageId, unlinking.at);
  if (!writable.ok) return writable;
  await db.delete(pageTopicLinks).where(eq(pageTopicLinks.pageId, command.data.pageId));
  return { ok: true };
}
