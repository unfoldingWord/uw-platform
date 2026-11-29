import {
  chatRefusalReasons,
  type ChannelSentenceKey,
  type ChatCommandWord,
  type ErrorReason,
} from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Logger } from '@uw/core/log';
import type { Database } from '@uw/db/client';
import { chatCommands, pagePathOf, type ChatCommand, type ChatEffect } from './commands.ts';
import {
  filingExists,
  recordFiling,
  type ChatRefusalReason,
  type FiledMessage,
  type FilingResult,
} from './filings.ts';
import { senderActing } from './sender.ts';
import type { PageTarget } from './targets.ts';

const MEETINGS_PATH = '/meetings';

export type Reply = (sentence: ChannelSentenceKey, path: string) => Promise<void>;

export type ChatRun = {
  readonly db: Database;
  readonly message: FiledMessage;
  readonly word: ChatCommandWord;
  readonly rest: string;
  readonly reply: Reply;
  readonly logger: Logger;
};

type Settled = {
  readonly result: FilingResult;
  readonly sentence: ChannelSentenceKey;
  readonly path: string;
};

type Unsettled = { readonly unsettled: ErrorReason };

const refusalSentenceOf = {
  sender_unknown: 'refused_unknown_sender',
  not_permitted: 'refused_not_editor',
  page_not_found: 'refused_not_editor',
  topic_not_linked: 'refused_not_linked',
  channel_not_mapped: 'refused_not_linked',
  capture_no_anchor: 'refused_no_anchor',
} as const satisfies Record<ChatRefusalReason, ChannelSentenceKey>;

const refusalSentences: ReadonlyMap<string, ChannelSentenceKey> = new Map(
  Object.entries(refusalSentenceOf),
);

const knownRefusals: ReadonlySet<string> = new Set(chatRefusalReasons);

function isChatRefusal(reason: ErrorReason): reason is ChatRefusalReason {
  return knownRefusals.has(reason);
}

const nothingCreated = { createdTaskId: null, createdPageId: null, reviewSetId: null };

function refusal(
  reason: ChatRefusalReason,
  page: { readonly pageId: string | null; readonly senderPersonId: string | null },
  path: string,
): Settled {
  return {
    result: { outcome: 'refused', refusalReason: reason, ...page, ...nothingCreated },
    sentence: refusalSentences.get(reason) ?? 'help',
    path,
  };
}

function settledOf(effect: ChatEffect, target: PageTarget, personId: string): Settled | Unsettled {
  const page = { pageId: target.pageId, senderPersonId: personId };
  if (!effect.ok) {
    return isChatRefusal(effect.reason)
      ? refusal(effect.reason, page, pagePathOf(target.pageId))
      : { unsettled: effect.reason };
  }
  const { outcome, createdTaskId, createdPageId, reviewSetId } = effect;
  return {
    result: { outcome, refusalReason: null, ...page, createdTaskId, createdPageId, reviewSetId },
    sentence: effect.sentence,
    path: effect.path,
  };
}

async function settle(
  run: ChatRun,
  target: PageTarget,
  command: Extract<ChatCommand, { files: true }>,
): Promise<Settled | Unsettled> {
  const { db, message } = run;
  const path = pagePathOf(target.pageId);
  const sender = await senderActing(db, message.senderEmail, message.at);
  if (sender === null) {
    return refusal('sender_unknown', { pageId: target.pageId, senderPersonId: null }, path);
  }
  const page = { pageId: target.pageId, senderPersonId: sender.personId };
  if (!can(sender.actor, 'write', { kind: 'area', area: target.jdArea }, message.at)) {
    return refusal('not_permitted', page, path);
  }
  const effect = await command.run({ db, target, message, rest: run.rest, sender });
  return settledOf(effect, target, sender.personId);
}

async function record(run: ChatRun, settled: Settled): Promise<void> {
  await recordFiling(run.db, run.message, run.word, settled.result);
  await run.reply(settled.sentence, settled.path);
  run.logger.info('chat filing', {
    outcome: `chat_${settled.result.outcome}`,
    message_id: run.message.messageId,
    word: run.word,
    refusal_reason: settled.result.refusalReason,
  });
}

async function replayed(run: ChatRun): Promise<boolean> {
  if (!(await filingExists(run.db, run.message.messageId))) return false;
  run.logger.info('chat filing replayed', {
    outcome: 'chat_filing_replayed',
    message_id: run.message.messageId,
  });
  return true;
}

export async function runChatCommand(run: ChatRun, target: PageTarget): Promise<void> {
  const command = chatCommands.get(run.word);
  if (command === undefined || !command.files || run.rest === '') {
    await run.reply('help', pagePathOf(target.pageId));
    run.logger.info('chat help', { outcome: 'chat_help', message_id: run.message.messageId });
    return;
  }
  if (await replayed(run)) return;
  const settled = await settle(run, target, command);
  if ('unsettled' in settled) {
    run.logger.warn('chat filing not settled', {
      outcome: 'chat_filing_failed',
      message_id: run.message.messageId,
      reason: settled.unsettled,
    });
    await run.reply('help', pagePathOf(target.pageId));
    return;
  }
  await record(run, settled);
}

export async function refuseUnlinked(run: ChatRun): Promise<void> {
  if (await replayed(run)) return;
  const page = { pageId: null, senderPersonId: null };
  await record(run, refusal('topic_not_linked', page, MEETINGS_PATH));
}
