import { eq } from 'drizzle-orm';
import type { CheckTaskItemCommand, ErrorReason } from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Transaction } from '@uw/db/client';
import { tasks } from '@uw/db/schema';
import { toggledItem } from './checklist.ts';
import type { TaskWrite } from './columns.ts';

export async function checkTaskItem(
  tx: Transaction,
  command: CheckTaskItemCommand,
  write: TaskWrite,
): Promise<ErrorReason | null> {
  const [task] = await tx
    .select({ area: tasks.jdArea, description: tasks.description })
    .from(tasks)
    .where(eq(tasks.id, command.taskId))
    .for('update');
  const area = { kind: 'area', area: task?.area ?? '' } as const;
  if (task === undefined || !can(write.actor, 'read', area, write.at)) return 'row_not_found';
  if (!can(write.actor, 'write', area, write.at)) return 'not_permitted';
  const toggled = toggledItem(task.description, command.item, command.checked);
  if (!toggled.ok) return toggled.reason;
  await tx
    .update(tasks)
    .set({ description: toggled.markdown, updatedBy: write.actor.identity, updatedAt: write.at })
    .where(eq(tasks.id, command.taskId));
  return null;
}
