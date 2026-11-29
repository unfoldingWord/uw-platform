import { asc, eq, sql } from 'drizzle-orm';
import type { CommentTaskCommand, TaskComment } from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { people, taskComments, tasks } from '@uw/db/schema';

const MOST_SHOWN = 200;

async function areaOfTask(db: Executor, taskId: string): Promise<string | null> {
  const [row] = await db.select({ area: tasks.jdArea }).from(tasks).where(eq(tasks.id, taskId));
  return row?.area ?? null;
}

async function readable(db: Executor, actor: Principal, taskId: string, at: Date) {
  const area = await areaOfTask(db, taskId);
  return area !== null && can(actor, 'read', { kind: 'area', area }, at);
}

export async function addTaskComment(
  db: Executor,
  actor: Principal,
  command: CommentTaskCommand,
  at: Date,
): Promise<boolean> {
  if (!(await readable(db, actor, command.taskId, at))) return false;
  await db
    .insert(taskComments)
    .values({
      id: command.commentId,
      taskId: command.taskId,
      author: actor.identity,
      bodyMd: command.bodyMd.trim(),
      createdAt: at,
    })
    .onConflictDoNothing();
  return true;
}

export async function taskCommentsOf(
  db: Executor,
  actor: Principal,
  taskId: string,
  at: Date,
): Promise<readonly TaskComment[]> {
  if (!(await readable(db, actor, taskId, at))) return [];
  const rows = await db
    .select({ comment: taskComments, name: people.displayName })
    .from(taskComments)
    .leftJoin(people, sql`${taskComments.author} = 'human:' || ${people.id}::text`)
    .where(eq(taskComments.taskId, taskId))
    .orderBy(asc(taskComments.createdAt), asc(taskComments.id))
    .limit(MOST_SHOWN);
  return rows.map(({ comment, name }) => ({
    id: comment.id,
    taskId: comment.taskId,
    author: comment.author,
    authorName: name,
    bodyMd: comment.bodyMd,
    createdAt: comment.createdAt.toISOString(),
  }));
}
