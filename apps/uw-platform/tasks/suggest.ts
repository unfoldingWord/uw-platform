import { z } from 'zod';
import { jdAreaSchema, type ErrorReason } from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Database, Transaction } from '@uw/db/client';
import { readPage } from '../pages/store.ts';
import { personById } from '../people/directory.ts';
import { insertTaskRow } from './columns.ts';

const suggestedTaskSchema = z.strictObject({
  taskId: z.uuid(),
  jdArea: jdAreaSchema,
  title: z
    .string()
    .max(200)
    .refine((value) => value.trim().length > 0),
  pageId: z.uuid().nullable(),
  due: z.iso.date().nullable(),
  assignees: z.array(z.uuid()).max(20),
  source: z.string().max(200),
  description: z.string().max(10_000),
});

export type SuggestedTask = z.infer<typeof suggestedTaskSchema>;

export type Suggested =
  | { readonly ok: true; readonly taskId: string; readonly status: 'suggested' }
  | { readonly ok: false; readonly reason: ErrorReason };

type Write = { readonly traceId: string; readonly at: Date };

async function allActive(tx: Transaction, ids: readonly string[]): Promise<boolean> {
  for (const id of new Set(ids)) {
    if ((await personById(tx, id))?.status !== 'active') return false;
  }
  return true;
}

async function refusalOf(
  tx: Transaction,
  actor: Principal,
  task: SuggestedTask,
  at: Date,
): Promise<ErrorReason | null> {
  if (!can(actor, 'write', { kind: 'area', area: task.jdArea }, at)) return 'not_permitted';
  if (task.pageId !== null && (await readPage(tx, actor, task.pageId, at)) === null) {
    return 'page_not_found';
  }
  return (await allActive(tx, task.assignees)) ? null : 'person_not_found';
}

async function suggestTaskWithin(
  tx: Transaction,
  actor: Principal,
  input: SuggestedTask,
  write: Write,
): Promise<Suggested> {
  const parsed = suggestedTaskSchema.safeParse(input);
  if (!parsed.success) return { ok: false, reason: 'invalid_value' };
  const task = parsed.data;
  const reason = await refusalOf(tx, actor, task, write.at);
  if (reason !== null) return { ok: false, reason };
  const values = {
    status: 'suggested',
    page_id: task.pageId,
    due: task.due,
    assignees: [...new Set(task.assignees)],
    source: task.source,
    description: task.description,
  };
  const row = { taskId: task.taskId, jdArea: task.jdArea, title: task.title.trim(), values };
  await insertTaskRow(tx, row, { actor, ...write });
  return { ok: true, taskId: task.taskId, status: 'suggested' };
}

export function suggestTask(
  db: Database,
  actor: Principal,
  input: SuggestedTask,
  write: Write,
): Promise<Suggested> {
  return db.transaction((tx) => suggestTaskWithin(tx, actor, input, write));
}
