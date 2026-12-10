import { and, asc, gt, inArray, type SQL } from 'drizzle-orm';
import { jdAreaSchema, syncTaskSchema } from '@uw/contracts';
import { tasks } from '@uw/db/schema';
import { mayHoldArea } from '../areas.ts';
import { pageOf, type Keyed, type SyncReader, type SyncSource } from '../source.ts';
import { isoOf, uuidAfter, uuidKeys } from './keys.ts';
import { shownTaskFields, type ShownTaskFields, type TaskField } from './task-fields.ts';

type TaskRow = typeof tasks.$inferSelect;

export function visibleTasks(reader: SyncReader): SQL | null {
  const areas = reader.areas.filter((area) =>
    mayHoldArea(reader.actor, area, reader.at, reader.holds),
  );
  return areas.length === 0 ? null : inArray(tasks.jdArea, areas);
}

function optionalValues(row: TaskRow): ReadonlyMap<TaskField, unknown> {
  return new Map<TaskField, unknown>([
    ['status', row.status],
    ['assignees', row.assignees],
    ['priority', row.priority],
    ['due', row.due],
    ['tags', row.tags],
    ['pageId', row.pageId],
    ['description', row.description],
  ]);
}

function synced(row: TaskRow, shownOn: ShownTaskFields): Keyed<'tasks'> {
  const area = jdAreaSchema.parse(row.jdArea);
  const shown = shownOn(area);
  const optional = [...optionalValues(row)].filter(([field]) => shown.has(field));
  return {
    key: row.id,
    area,
    row: syncTaskSchema.parse({
      id: row.id,
      jdArea: row.jdArea,
      title: row.title,
      createdAt: isoOf(row.createdAt),
      updatedAt: isoOf(row.updatedAt),
      completedAt: isoOf(row.completedAt),
      ...Object.fromEntries(optional),
    }),
  };
}

async function tasksWhere(
  reader: SyncReader,
  where: SQL | undefined,
  limit: number,
): Promise<Keyed<'tasks'>[]> {
  const visible = visibleTasks(reader);
  if (visible === null) return [];
  const shown = await shownTaskFields(reader.db, reader.actor, reader.at);
  if (shown === null) return [];
  const rows = await reader.db
    .select()
    .from(tasks)
    .where(and(visible, where))
    .orderBy(asc(tasks.id))
    .limit(limit);
  return rows.map((row) => synced(row, shown));
}

export const tasksSource: SyncSource<'tasks'> = {
  table: 'tasks',
  eligibility: 'sync',
  scope: 'interest',
  read: async (reader, keys) => {
    const ids = uuidKeys(keys);
    if (ids.length === 0) return [];
    return tasksWhere(reader, inArray(tasks.id, ids), ids.length);
  },
  boot: async (reader, { after, limit }) => {
    const from = uuidAfter(after);
    const rows = await tasksWhere(reader, from === null ? undefined : gt(tasks.id, from), limit);
    return pageOf(rows, limit);
  },
};
