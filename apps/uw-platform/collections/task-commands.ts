import type { CheckTaskItemCommand, CommentTaskCommand } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { checkTaskItem } from '../tasks/check-item.ts';
import { addTaskComment } from '../tasks/comments.ts';
import type { Request } from './definition-commands.ts';
import { refusal, type CollectionOutcome } from './outcome.ts';
import { settle } from './requests.ts';

const TASKS = 'tasks';

export function commentTask(
  db: Database,
  command: CommentTaskCommand,
  request: Request,
): Promise<CollectionOutcome> {
  return settle(db, request.actor, command, async (tx) => {
    const refused = await addTaskComment(tx, request.actor, command, request.at);
    if (refused !== null) return refusal(refused);
    return { ok: true, collection: TASKS, version: 1, rowId: command.taskId };
  });
}

export function checkItem(
  db: Database,
  command: CheckTaskItemCommand,
  request: Request,
): Promise<CollectionOutcome> {
  return settle(db, request.actor, command, async (tx) => {
    const refused = await checkTaskItem(tx, command, request);
    if (refused !== null) return refusal(refused);
    return { ok: true, collection: TASKS, version: 1, rowId: command.taskId };
  });
}
