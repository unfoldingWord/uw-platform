import { and, desc, eq, sql } from 'drizzle-orm';
import type { CommentTaskCommand, ErrorReason, TaskComment } from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { people, taskComments, tasks } from '@uw/db/schema';

const MOST_SHOWN = 200;

export type CommentPage = {
  readonly comments: readonly TaskComment[];
  readonly earlier: string | null;
};

async function areaOfTask(db: Executor, taskId: string): Promise<string | null> {
  const [row] = await db.select({ area: tasks.jdArea }).from(tasks).where(eq(tasks.id, taskId));
  return row?.area ?? null;
}

async function readable(db: Executor, actor: Principal, taskId: string, at: Date) {
  const area = await areaOfTask(db, taskId);
  return area !== null && can(actor, 'read', { kind: 'area', area }, at);
}

async function sameComment(db: Executor, actor: Principal, command: CommentTaskCommand) {
  const [held] = await db.select().from(taskComments).where(eq(taskComments.id, command.commentId));
  return (
    held !== undefined &&
    held.taskId === command.taskId &&
    held.author === actor.identity &&
    held.bodyMd === command.bodyMd.trim()
  );
}

export async function addTaskComment(
  db: Executor,
  actor: Principal,
  command: CommentTaskCommand,
  at: Date,
): Promise<ErrorReason | null> {
  if (!(await readable(db, actor, command.taskId, at))) return 'row_not_found';
  const [added] = await db
    .insert(taskComments)
    .values({
      id: command.commentId,
      taskId: command.taskId,
      author: actor.identity,
      bodyMd: command.bodyMd.trim(),
      createdAt: at,
    })
    .onConflictDoNothing()
    .returning({ id: taskComments.id });
  if (added !== undefined || (await sameComment(db, actor, command))) return null;
  return 'comment_exists';
}

function beforeOf(before: string | null) {
  if (before === null) return undefined;
  const cursor = sql`(SELECT c.created_at FROM task_comments c WHERE c.id = ${before}::uuid)`;
  return sql`(${taskComments.createdAt}, ${taskComments.id}) < (${cursor}, ${before}::uuid)`;
}

export async function taskCommentsOf(
  db: Executor,
  reader: { readonly actor: Principal; readonly at: Date },
  taskId: string,
  before: string | null,
): Promise<CommentPage> {
  if (!(await readable(db, reader.actor, taskId, reader.at)))
    return { comments: [], earlier: null };
  const rows = await db
    .select({ comment: taskComments, name: people.displayName })
    .from(taskComments)
    .leftJoin(people, sql`${taskComments.author} = 'human:' || ${people.id}::text`)
    .where(and(eq(taskComments.taskId, taskId), beforeOf(before)))
    .orderBy(desc(taskComments.createdAt), desc(taskComments.id))
    .limit(MOST_SHOWN + 1);
  const shown = rows.slice(0, MOST_SHOWN).reverse();
  return {
    comments: shown.map(({ comment, name }) => ({
      id: comment.id,
      taskId: comment.taskId,
      author: comment.author,
      authorName: name,
      bodyMd: comment.bodyMd,
      createdAt: comment.createdAt.toISOString(),
    })),
    earlier: rows.length > MOST_SHOWN ? (shown[0]?.comment.id ?? null) : null,
  };
}
