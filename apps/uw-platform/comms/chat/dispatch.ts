import {
  commentPageCommandSchema,
  jdAreaSchema,
  ZULIP_TEXT_LIMIT,
  type IngestEnvelope,
  type JdArea,
  type ZulipMessage,
} from '@uw/contracts';
import type { Logger } from '@uw/core/log';
import type { Database } from '@uw/db/client';
import type { Caller, Kernel, Notifier } from '@uw/harness';
import type { ZulipConfig } from '../../notify/zulip/config.ts';
import { addComment } from '../../pages/comments.ts';
import { personByEmail } from '../../people/directory.ts';
import { pagePathOf } from './commands.ts';
import type { FiledMessage } from './filings.ts';
import { messageUuid } from './ids.ts';
import { chatCommandOf, withoutBotMention, type ChatBot, type ChatCommandText } from './parse.ts';
import { refuseUnlinked, runChatCommand, type ChatRun, type Reply } from './run.ts';
import { senderActing } from './sender.ts';
import { chatTargetOf, type HarnessTarget, type PageTarget } from './targets.ts';

type ChannelAnnouncer = Pick<Notifier, 'announce'>;

export type ChatDeps = {
  readonly db: Database;
  readonly kernel: Kernel;
  readonly config: ZulipConfig | null;
  readonly notifier: ChannelAnnouncer;
  readonly now: () => Date;
};

type Message = ZulipMessage['message'];

type Incoming = {
  readonly deps: ChatDeps;
  readonly envelope: IngestEnvelope;
  readonly message: Message;
  readonly bot: ChatBot;
  readonly channel: string;
  readonly logger: Logger;
  readonly at: Date;
};

function fieldsOf(incoming: Incoming) {
  return { delivery_id: incoming.envelope.deliveryId, message_id: incoming.message.id };
}

function callerOf(envelope: IngestEnvelope): Caller {
  return { actor: envelope.principal, traceId: envelope.traceId, requestId: null };
}

function replyIn(incoming: Incoming, jdArea: JdArea): Reply {
  return async (sentence, path) => {
    await incoming.deps.notifier.announce({
      jdArea,
      topic: incoming.message.subject,
      sentence,
      path,
      traceId: incoming.envelope.traceId,
    });
  };
}

function filedMessage(incoming: Incoming): FiledMessage {
  return {
    messageId: incoming.message.id,
    channel: incoming.channel,
    topic: incoming.message.subject,
    senderEmail: incoming.message.sender_email,
    traceId: incoming.envelope.traceId,
    at: incoming.at,
  };
}

function runOf(incoming: Incoming, command: ChatCommandText, jdArea: JdArea): ChatRun {
  return {
    db: incoming.deps.db,
    message: filedMessage(incoming),
    word: command.word,
    rest: command.rest,
    reply: replyIn(incoming, jdArea),
    logger: incoming.logger,
  };
}

function areaOfChannel(config: ZulipConfig, channel: string): JdArea | null {
  const found = [...config.channels].find(([, name]) => name === channel)?.[0];
  return jdAreaSchema.safeParse(found).data ?? null;
}

async function unknownTopic(incoming: Incoming, command: ChatCommandText | null): Promise<void> {
  const { config } = incoming.deps;
  const area = config === null ? null : areaOfChannel(config, incoming.channel);
  if (command === null || area === null) {
    incoming.logger.info('zulip topic unknown', {
      outcome: 'zulip_topic_unknown',
      ...fieldsOf(incoming),
    });
    return;
  }
  await refuseUnlinked(runOf(incoming, command, area));
}

async function harnessComment(incoming: Incoming, target: HarnessTarget): Promise<void> {
  const { deps, message, logger } = incoming;
  const person = await personByEmail(deps.db, message.sender_email);
  const recorded = await deps.kernel.items.recordComment(callerOf(incoming.envelope), {
    harnessId: target.harnessId,
    itemId: target.itemId,
    messageId: message.id,
    topic: message.subject,
    personId: person?.personId ?? null,
    email: message.sender_email,
    text: message.content,
  });
  const fields = { ...fieldsOf(incoming), harness_id: target.harnessId };
  if (recorded.status === 'accepted') {
    logger.info('zulip reply recorded', { outcome: 'comment_recorded', ...fields });
    return;
  }
  logger.warn('zulip reply refused', { outcome: recorded.reason, ...fields });
}

async function turnCommand(incoming: Incoming, target: PageTarget) {
  const { message, bot } = incoming;
  return commentPageCommandSchema.safeParse({
    command: 'comment_page',
    requestId: await messageUuid(message.id, 'turn-request'),
    commentId: await messageUuid(message.id, 'turn'),
    pageId: target.pageId,
    bodyMd: withoutBotMention(message.content, bot).slice(0, ZULIP_TEXT_LIMIT),
    quote: null,
  });
}

async function pageTurn(incoming: Incoming, target: PageTarget): Promise<void> {
  const { deps, message, logger, at } = incoming;
  const sender = await senderActing(deps.db, message.sender_email, at);
  if (sender === null) {
    await replyIn(incoming, target.jdArea)('refused_unknown_sender', pagePathOf(target.pageId));
    logger.info('zulip sender unknown', { outcome: 'zulip_sender_unknown', ...fieldsOf(incoming) });
    return;
  }
  const command = await turnCommand(incoming, target);
  if (!command.success) {
    logger.info('zulip turn empty', { outcome: 'zulip_turn_empty', ...fieldsOf(incoming) });
    return;
  }
  const origin = { via: 'zulip', zulipMessageId: message.id } as const;
  const added = await addComment(deps.db, sender.actor, command.data, at, origin);
  const outcome = added.ok ? 'conversation_turn_recorded' : added.reason;
  logger.info('zulip conversation turn', {
    outcome,
    ...fieldsOf(incoming),
    page_id: target.pageId,
  });
}

async function dispatchTo(incoming: Incoming, target: HarnessTarget | PageTarget): Promise<void> {
  const command = chatCommandOf(incoming.message.content, incoming.bot);
  if (target.kind === 'harness') return harnessComment(incoming, target);
  if (command === null) return pageTurn(incoming, target);
  return runChatCommand(runOf(incoming, command, target.jdArea), target);
}

function botOf(deps: ChatDeps, payload: ZulipMessage): ChatBot {
  return { userId: deps.config?.botUserId ?? null, fullName: payload.bot_full_name ?? null };
}

export async function handleChatMessage(
  deps: ChatDeps,
  envelope: IngestEnvelope,
  payload: ZulipMessage,
  logger: Logger,
): Promise<void> {
  const { message } = payload;
  const bot = botOf(deps, payload);
  const channel = typeof message.display_recipient === 'string' ? message.display_recipient : '';
  const incoming = { deps, envelope, message, bot, channel, logger, at: deps.now() };
  const lookup = { caller: callerOf(envelope), channel, topic: message.subject };
  const target = await chatTargetOf({ db: deps.db, kernel: deps.kernel }, lookup);
  if (target === null) return unknownTopic(incoming, chatCommandOf(message.content, bot));
  if (deps.config === null) {
    logger.warn('zulip not configured', { outcome: 'zulip_not_configured', ...fieldsOf(incoming) });
    return;
  }
  if (deps.config.channels.get(target.jdArea) !== channel) {
    logger.warn('zulip channel mismatch', {
      outcome: 'zulip_channel_mismatch',
      ...fieldsOf(incoming),
    });
    return;
  }
  return dispatchTo(incoming, target);
}
