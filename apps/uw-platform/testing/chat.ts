import { randomUUID } from 'node:crypto';
import {
  ingestEnvelopeSchema,
  type IngestEnvelope,
  type PageType,
  type Principal,
} from '@uw/contracts';
import { createLogger } from '@uw/core/log';
import type { Database } from '@uw/db/client';
import { seedPage } from '@uw/db/test-seed';
import type { ChannelNotice, ZulipDecision } from '@uw/harness';
import { linkTopic } from '../comms/chat/topics.ts';
import { notifyConfigOf } from '../notify/config.ts';
import { zulipEnv } from '../notify/testing.ts';
import { zulipIngestHandler } from '../notify/zulip/inbound.ts';
import { collectionsAt, personWith } from './collections.ts';
import { kernelOn } from './kernel.ts';

export const AREA = '80-89';
export const CHANNEL = '80-89 Tech & SLR';
export const chatAt = collectionsAt;
export const chatConfig = notifyConfigOf(
  zulipEnv({ [AREA]: CHANNEL, '20-29': '20-29 Other' }),
).zulip;

let messages = 9000;

export type ChatMessage = {
  readonly subject: string;
  readonly content?: string;
  readonly sender_email?: string;
  readonly type?: 'stream' | 'private';
  readonly display_recipient?: string;
  readonly id?: number;
};

export type Delivered = {
  readonly outcome: string;
  readonly outcomes: readonly unknown[];
  readonly lines: readonly Record<string, unknown>[];
  readonly notices: readonly ChannelNotice[];
  readonly messageId: number;
};

function nextMessageId(): number {
  messages += 1;
  return messages;
}

function envelopeOf(message: ChatMessage, id: number, principal: Principal): IngestEnvelope {
  return ingestEnvelopeSchema.parse({
    envelopeVersion: 1,
    traceId: randomUUID(),
    source: 'zulip',
    deliveryId: `zulip:${id}`,
    event: 'message',
    receivedAt: '2026-11-21T12:00:00.000Z',
    principal,
    payload: {
      trigger: 'mention',
      bot_email: 'harness-bot@chat.example.org',
      bot_full_name: 'Platform Bot',
      message: {
        id,
        type: 'stream',
        display_recipient: CHANNEL,
        sender_email: 'nobody@partner.example',
        content: '@**Platform Bot** hello',
        timestamp: 1790000000,
        ...message,
      },
    },
    payloadTruncated: false,
  });
}

function announcer(notices: ChannelNotice[], decision: ZulipDecision) {
  return {
    announce: async (notice: ChannelNotice) => {
      notices.push(notice);
      return decision;
    },
  };
}

export async function deliverChat(
  db: Database,
  message: ChatMessage,
  edge: Principal,
): Promise<Delivered> {
  const lines: Record<string, unknown>[] = [];
  const notices: ChannelNotice[] = [];
  const logger = createLogger(
    { traceId: randomUUID(), commit: 'test', route: 'queue ingest', principal: null },
    (line) => lines.push(JSON.parse(line) as Record<string, unknown>),
  );
  const handler = zulipIngestHandler({
    db,
    kernel: kernelOn(db, { now: () => chatAt }),
    config: chatConfig,
    notifier: announcer(notices, 'posted'),
    now: () => chatAt,
  });
  const messageId = message.id ?? nextMessageId();
  const outcome = await handler(envelopeOf(message, messageId, edge), logger);
  return { outcome, outcomes: lines.map((line) => line['outcome']), lines, notices, messageId };
}

export type LinkedPage = { readonly pageId: string; readonly topic: string };

export async function linkedPage(
  db: Database,
  page: { readonly type?: PageType; readonly bodyMd?: string; readonly area?: string } = {},
): Promise<LinkedPage> {
  const pageId = randomUUID();
  const topic = `Venue plans ${pageId.slice(0, 8)}`;
  const jdArea = page.area ?? AREA;
  await seedPage(db, {
    id: pageId,
    type: page.type ?? 'project',
    status: 'active',
    jdArea,
    bodyMd: page.bodyMd ?? '# Venue\n',
    slug: `venue-${pageId.slice(0, 8)}`,
    title: 'Venue',
  });
  const linker = await personWith(db, 'linker', [{ role: 'editor', area: jdArea }]);
  const command = { command: 'link_topic' as const, requestId: randomUUID(), pageId, topic };
  const linked = await linkTopic(db, linker, command, { config: chatConfig, at: chatAt });
  if (!linked.ok) throw new Error(`the chat rig links its page topic: ${linked.reason}`);
  return { pageId, topic };
}
