import type { ChannelSentenceKey, ChatCommandWord, ErrorReason, IntakeKind } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { pgErrorCode } from '@uw/db/errors';
import { fileIntake } from '../../pages/intake-pages.ts';
import { suggestTask, type Suggested, type SuggestedTask } from '../../tasks/suggest.ts';
import { captureLine, type Captured } from './captures.ts';
import {
  isChatRefusal,
  recordChatOrigin,
  type ChatRefusalReason,
  type FiledMessage,
} from './filings.ts';
import { messageUuid } from './ids.ts';
import { ownerNamed } from './owners.ts';
import { filedTaskOf, lineOf } from './parse.ts';
import type { ChatSender } from './sender.ts';
import type { PageTarget } from './targets.ts';

const UNIQUE_VIOLATION = '23505';
const INTAKE_TITLE_LIMIT = 200;

type ChatContext = {
  readonly db: Database;
  readonly target: PageTarget;
  readonly message: FiledMessage;
  readonly rest: string;
  readonly sender: ChatSender;
};

export type ChatEffect =
  | {
      readonly ok: true;
      readonly outcome: 'filed' | 'captured' | 'review_set';
      readonly sentence: ChannelSentenceKey;
      readonly path: string;
      readonly createdTaskId: string | null;
      readonly createdPageId: string | null;
      readonly reviewSetId: string | null;
      readonly captureRefused: ChatRefusalReason | null;
    }
  | { readonly ok: false; readonly reason: ErrorReason };

export type ChatCommand =
  | { readonly files: true; readonly run: (context: ChatContext) => Promise<ChatEffect> }
  | { readonly files: false; readonly sentence: ChannelSentenceKey };

type TaskFiled =
  { readonly ok: true; readonly taskId: string } | Extract<ChatEffect, { ok: false }>;

export function pagePathOf(pageId: string): string {
  return `/pages/${encodeURIComponent(pageId)}`;
}

function writeOf(context: ChatContext) {
  return { traceId: context.message.traceId, at: context.message.at };
}

async function suggestOnce(context: ChatContext, input: SuggestedTask): Promise<Suggested> {
  try {
    return await suggestTask(context.db, context.sender.actor, input, writeOf(context));
  } catch (error) {
    if (pgErrorCode(error) !== UNIQUE_VIOLATION) throw error;
    return { ok: true, taskId: input.taskId, status: 'suggested' };
  }
}

async function fileTask(context: ChatContext): Promise<TaskFiled> {
  const { db, target, message } = context;
  const text = filedTaskOf(context.rest);
  if (text.title === '') return { ok: false, reason: 'invalid_value' };
  const owner = await ownerNamed(db, target.jdArea, text.ownerName, message.at);
  const taskId = await messageUuid(message.messageId, 'task');
  const suggested = await suggestOnce(context, {
    taskId,
    jdArea: target.jdArea,
    title: text.title,
    pageId: target.pageId,
    due: text.due,
    assignees: owner === null ? [] : [owner],
    source: 'chat',
    description: '',
  });
  if (!suggested.ok) return suggested;
  await recordChatOrigin(db, {
    taskId,
    messageId: message.messageId,
    excerpt: text.title,
    recordedBy: context.sender.actor.identity,
    due: text.due,
    at: message.at,
  });
  return { ok: true, taskId };
}

function filed(context: ChatContext, sentence: ChannelSentenceKey) {
  return {
    ok: true,
    outcome: 'filed',
    sentence,
    path: pagePathOf(context.target.pageId),
    createdTaskId: null,
    createdPageId: null,
    reviewSetId: null,
    captureRefused: null,
  } as const;
}

async function capture(context: ChatContext, heading: 'Decisions' | 'Action items') {
  return captureLine(
    context.db,
    context.sender.actor,
    {
      pageId: context.target.pageId,
      heading,
      line: lineOf(context.rest),
      requestId: await messageUuid(context.message.messageId, `capture:${heading}`),
    },
    writeOf(context),
  );
}

async function taskCommand(context: ChatContext): Promise<ChatEffect> {
  const task = await fileTask(context);
  if (!task.ok) return task;
  return { ...filed(context, 'filed_task'), createdTaskId: task.taskId };
}

async function actionCommand(context: ChatContext): Promise<ChatEffect> {
  const task = await fileTask(context);
  if (!task.ok) return task;
  const captured = await capture(context, 'Action items');
  const done = { ...filed(context, 'filed_task'), createdTaskId: task.taskId };
  if (captured.ok) return { ...done, reviewSetId: captured.reviewSetId };
  if (isChatRefusal(captured.reason)) return { ...done, captureRefused: captured.reason };
  return captured;
}

function capturedEffect(context: ChatContext, captured: Captured): ChatEffect {
  if (!captured.ok) return captured;
  const sentence = captured.outcome === 'captured' ? 'captured' : 'capture_suggested';
  return {
    ...filed(context, sentence),
    outcome: captured.outcome,
    reviewSetId: captured.reviewSetId,
  };
}

async function decisionCommand(context: ChatContext): Promise<ChatEffect> {
  return capturedEffect(context, await capture(context, 'Decisions'));
}

function intakeCommand(kind: IntakeKind, sentence: ChannelSentenceKey): ChatCommand {
  return {
    files: true,
    run: async (context) => {
      const { message, target } = context;
      const pageId = await messageUuid(message.messageId, 'intake');
      const result = await fileIntake(
        context.db,
        context.sender.actor,
        {
          pageId,
          requestId: await messageUuid(message.messageId, 'intake-request'),
          jdArea: target.jdArea,
          title: lineOf(context.rest).slice(0, INTAKE_TITLE_LIMIT),
          bodyMd: '',
          parentId: target.pageId,
          kind,
          filedVia: 'chat',
          entity: target.pageId,
          topic: target.topic,
        },
        writeOf(context),
      );
      if (!result.ok) return { ok: false, reason: result.reason };
      return { ...filed(context, sentence), path: pagePathOf(pageId), createdPageId: pageId };
    },
  };
}

export const chatCommands: ReadonlyMap<ChatCommandWord, ChatCommand> = new Map<
  ChatCommandWord,
  ChatCommand
>([
  ['task', { files: true, run: taskCommand }],
  ['intake', intakeCommand('request', 'filed_intake')],
  ['idea', intakeCommand('idea', 'filed_idea')],
  ['decision', { files: true, run: decisionCommand }],
  ['action', { files: true, run: actionCommand }],
  ['help', { files: false, sentence: 'help' }],
]);
