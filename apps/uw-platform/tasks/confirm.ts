import { eq } from 'drizzle-orm';
import {
  commsCommandSchemas,
  type CommsCommandOf,
  type ErrorReason,
  type TaskStatus,
} from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Database, Executor, Transaction } from '@uw/db/client';
import { meetings, taskOrigins } from '@uw/db/schema';
import { lockedTask, writeTaskColumn, type TaskColumn, type TaskRecord } from './columns.ts';

type Write = { readonly traceId: string; readonly at: Date };

export type TaskDecision =
  | { readonly ok: true; readonly taskId: string; readonly status: TaskStatus }
  | { readonly ok: false; readonly reason: ErrorReason };

const SUGGESTED: TaskStatus = 'suggested';
const LEAVES_WITHOUT_CONFIRMING: ReadonlySet<unknown> = new Set([SUGGESTED, 'dismissed']);

async function organizerOf(db: Executor, taskId: string): Promise<string | null> {
  const [row] = await db
    .select({ organizer: meetings.organizerPersonId })
    .from(taskOrigins)
    .innerJoin(meetings, eq(meetings.pageId, taskOrigins.meetingPageId))
    .where(eq(taskOrigins.taskId, taskId));
  return row?.organizer ?? null;
}

async function mayConfirm(
  db: Executor,
  actor: Principal,
  task: TaskRecord,
  at: Date,
): Promise<ErrorReason | null> {
  if (actor.kind !== 'person' || actor.personId === null) return 'not_permitted';
  if (!can(actor, 'write', { kind: 'area', area: task.jdArea }, at)) return 'not_permitted';
  if (task.assignees.includes(actor.personId)) return null;
  return (await organizerOf(db, task.id)) === actor.personId ? null : 'not_task_confirmer';
}

function sameAssignees(task: TaskRecord, value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  const wanted = new Set(value);
  return wanted.size === task.assignees.length && task.assignees.every((id) => wanted.has(id));
}

export function taskChangeRefusal(
  db: Executor,
  actor: Principal,
  task: TaskRecord,
  change: { readonly column: TaskColumn; readonly value: unknown },
  at: Date,
): Promise<ErrorReason | null> {
  if (task.status !== SUGGESTED) return Promise.resolve(null);
  if (change.column === 'status' && !LEAVES_WITHOUT_CONFIRMING.has(change.value)) {
    return mayConfirm(db, actor, task, at);
  }
  const joins = task.assignees.length > 0 && !sameAssignees(task, change.value);
  if (change.column === 'assignees' && joins) return mayConfirm(db, actor, task, at);
  return Promise.resolve(null);
}

async function decideIn(
  tx: Transaction,
  actor: Principal,
  change: { readonly taskId: string; readonly to: TaskStatus },
  write: Write,
): Promise<TaskDecision> {
  const task = await lockedTask(tx, change.taskId);
  if (task === null || !can(actor, 'read', { kind: 'area', area: task.jdArea }, write.at)) {
    return { ok: false, reason: 'row_not_found' };
  }
  if (task.status !== SUGGESTED) return { ok: false, reason: 'task_not_suggested' };
  const reason = await mayConfirm(tx, actor, task, write.at);
  if (reason !== null) return { ok: false, reason };
  await writeTaskColumn(tx, task, { column: 'status', value: change.to }, { actor, ...write });
  return { ok: true, taskId: task.id, status: change.to };
}

function decide(
  db: Database,
  actor: Principal,
  change: { readonly taskId: string; readonly to: TaskStatus },
  write: Write,
): Promise<TaskDecision> {
  if (actor.kind !== 'person') return Promise.resolve({ ok: false, reason: 'not_permitted' });
  return db.transaction((tx) => decideIn(tx, actor, change, write));
}

export function confirmTask(
  db: Database,
  actor: Principal,
  command: CommsCommandOf<'confirm_task'>,
  write: Write,
): Promise<TaskDecision> {
  const parsed = commsCommandSchemas.confirm_task.safeParse(command);
  if (!parsed.success) return Promise.resolve({ ok: false, reason: 'malformed_command' });
  return decide(db, actor, { taskId: parsed.data.taskId, to: 'open' }, write);
}

export function dismissTask(
  db: Database,
  actor: Principal,
  command: CommsCommandOf<'dismiss_task'>,
  write: Write,
): Promise<TaskDecision> {
  const parsed = commsCommandSchemas.dismiss_task.safeParse(command);
  if (!parsed.success) return Promise.resolve({ ok: false, reason: 'malformed_command' });
  return decide(db, actor, { taskId: parsed.data.taskId, to: 'dismissed' }, write);
}
