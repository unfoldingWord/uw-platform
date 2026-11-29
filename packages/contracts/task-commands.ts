import { z } from 'zod';
import { fileContentTypes, MAX_FILE_BYTES } from './page-reads.ts';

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

export const taskFileSchema = z.object({
  id: z.uuid(),
  taskId: z.uuid(),
  name: z.string().min(1).max(200),
  contentType: z.enum(fileContentTypes),
  size: z.number().int().min(1).max(MAX_FILE_BYTES),
  uploadedBy: z.string().min(1),
  createdAt: z.iso.datetime(),
  url: z.string().min(1),
});

export const taskFileReplySchema = z.object({
  status: z.literal('accepted'),
  file: taskFileSchema,
});

export type TaskFile = z.infer<typeof taskFileSchema>;
export type CommentTaskCommand = z.infer<typeof commentTaskCommandSchema>;
export type CheckTaskItemCommand = z.infer<typeof checkTaskItemCommandSchema>;
export type TaskComment = z.infer<typeof taskCommentSchema>;
