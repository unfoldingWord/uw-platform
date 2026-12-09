import { and, asc, eq, gt, inArray, type SQL } from 'drizzle-orm';
import { jdAreaSchema, syncTaskCommentSchema, type JdArea } from '@uw/contracts';
import { taskComments, tasks } from '@uw/db/schema';
import { pageOf, type Keyed, type SyncReader, type SyncSource } from '../source.ts';
import { isoOf, uuidAfter, uuidKeys } from './keys.ts';
import { shownTaskFields } from './task-fields.ts';
import { visibleTasks } from './tasks.ts';

type CommentRow = typeof taskComments.$inferSelect;

function synced(row: CommentRow, area: JdArea): Keyed<'task_comments'> {
  return {
    key: row.id,
    area,
    row: syncTaskCommentSchema.parse({
      id: row.id,
      taskId: row.taskId,
      author: row.author,
      bodyMd: row.bodyMd,
      createdAt: isoOf(row.createdAt),
    }),
  };
}

async function commentsWhere(
  reader: SyncReader,
  where: SQL | undefined,
  limit: number,
): Promise<Keyed<'task_comments'>[]> {
  const visible = visibleTasks(reader);
  if (visible === null) return [];
  if ((await shownTaskFields(reader.db, reader.actor, reader.at)) === null) return [];
  const rows = await reader.db
    .select({ comment: taskComments, area: tasks.jdArea })
    .from(taskComments)
    .innerJoin(tasks, eq(tasks.id, taskComments.taskId))
    .where(and(visible, where))
    .orderBy(asc(taskComments.id))
    .limit(limit);
  return rows.map((row) => synced(row.comment, jdAreaSchema.parse(row.area)));
}

export const taskCommentsSource: SyncSource<'task_comments'> = {
  table: 'task_comments',
  eligibility: 'sync',
  scope: 'interest',
  read: async (reader, keys) => {
    const ids = uuidKeys(keys);
    if (ids.length === 0) return [];
    return commentsWhere(reader, inArray(taskComments.id, ids), ids.length);
  },
  boot: async (reader, { after, limit }) => {
    const from = uuidAfter(after);
    const rows = await commentsWhere(
      reader,
      from === null ? undefined : gt(taskComments.id, from),
      limit,
    );
    return pageOf(rows, limit);
  },
};
