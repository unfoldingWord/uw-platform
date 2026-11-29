import { eq } from 'drizzle-orm';
import {
  chatRefusalReasons,
  ORIGIN_EXCERPT_LIMIT,
  type ChatCommandWord,
  type ChatFilingOutcome,
  type ErrorReason,
} from '@uw/contracts';
import type { Executor } from '@uw/db/client';
import { chatFilings, taskOrigins } from '@uw/db/schema';

export type ChatRefusalReason = (typeof chatRefusalReasons)[number];

const knownRefusals: ReadonlySet<string> = new Set(chatRefusalReasons);

export function isChatRefusal(reason: ErrorReason): reason is ChatRefusalReason {
  return knownRefusals.has(reason);
}

export type FiledMessage = {
  readonly messageId: number;
  readonly channel: string;
  readonly topic: string;
  readonly senderEmail: string;
  readonly traceId: string;
  readonly at: Date;
};

export type FilingResult = {
  readonly outcome: ChatFilingOutcome;
  readonly refusalReason: ChatRefusalReason | null;
  readonly senderPersonId: string | null;
  readonly pageId: string | null;
  readonly createdTaskId: string | null;
  readonly createdPageId: string | null;
  readonly reviewSetId: string | null;
};

export type ChatOrigin = {
  readonly taskId: string;
  readonly messageId: number;
  readonly excerpt: string;
  readonly recordedBy: string;
  readonly due: string | null;
  readonly at: Date;
};

export async function filingExists(db: Executor, messageId: number): Promise<boolean> {
  const [row] = await db
    .select({ id: chatFilings.zulipMessageId })
    .from(chatFilings)
    .where(eq(chatFilings.zulipMessageId, messageId));
  return row !== undefined;
}

export async function recordFiling(
  db: Executor,
  message: FiledMessage,
  word: ChatCommandWord,
  result: FilingResult,
): Promise<void> {
  await db
    .insert(chatFilings)
    .values({
      zulipMessageId: message.messageId,
      channel: message.channel,
      topic: message.topic,
      senderEmail: message.senderEmail,
      word,
      traceId: message.traceId,
      receivedAt: message.at,
      ...result,
    })
    .onConflictDoNothing();
}

export async function recordChatOrigin(db: Executor, origin: ChatOrigin): Promise<void> {
  await db
    .insert(taskOrigins)
    .values({
      taskId: origin.taskId,
      origin: 'chat',
      excerpt: origin.excerpt.slice(0, ORIGIN_EXCERPT_LIMIT),
      zulipMessageId: origin.messageId,
      statedDue: origin.due,
      recordedBy: origin.recordedBy,
      recordedAt: origin.at,
    })
    .onConflictDoNothing();
}
