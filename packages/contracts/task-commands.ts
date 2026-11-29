import { z } from 'zod';

export const commentTaskCommandSchema = z.object({
  command: z.literal('comment_task'),
  requestId: z.uuid(),
  commentId: z.uuid(),
  taskId: z.uuid(),
  bodyMd: z
    .string()
    .max(10_000)
    .refine((value) => value.trim().length > 0, 'a comment is not blank'),
});

export const checkTaskItemCommandSchema = z.object({
  command: z.literal('check_task_item'),
  requestId: z.uuid(),
  taskId: z.uuid(),
  item: z.number().int().min(0).max(499),
  checked: z.boolean(),
});

export const taskCommentSchema = z.object({
  id: z.uuid(),
  taskId: z.uuid(),
  author: z.string(),
  authorName: z.string().nullable(),
  bodyMd: z.string(),
  createdAt: z.iso.datetime(),
});

export type CommentTaskCommand = z.infer<typeof commentTaskCommandSchema>;
export type CheckTaskItemCommand = z.infer<typeof checkTaskItemCommandSchema>;
export type TaskComment = z.infer<typeof taskCommentSchema>;
