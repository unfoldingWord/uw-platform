import type { Context } from 'hono';
import { z } from 'zod';
import { MAX_FILE_BYTES, taskFileReplySchema } from '@uw/contracts';
import type { AppEnv } from '../deps.ts';
import { refuse } from '../http/outcomes.ts';
import { boundedBytes, fromThisSite, mediaType, servedResponse } from '../pages/file-handlers.ts';
import { bucketFiles } from '../pages/file-store.ts';
import { removeTaskFile, serveTaskFile, storeTaskFile, taskWriteRefusal } from '../tasks/files.ts';

type Asked = { readonly taskId: string; readonly fileId: string };

function askedOf(c: Context<AppEnv>): Asked | null {
  const taskId = z.uuid().safeParse(c.req.param('rowId'));
  const fileId = z.uuid().safeParse(c.req.param('fileId'));
  if (!fromThisSite(c.req.raw) || !taskId.success || !fileId.success) return null;
  return { taskId: taskId.data, fileId: fileId.data };
}

function ready(c: Context<AppEnv>) {
  const database = c.get('database');
  const actor = c.get('principal');
  if (database === null) return { refused: refuse(c, 'database_not_configured') } as const;
  if (actor === null) return { refused: refuse(c, 'unauthenticated') } as const;
  if (c.env.FILES === undefined) return { refused: refuse(c, 'not_wired') } as const;
  const reader = { actor, at: c.get('now') };
  return { db: database.db, reader, store: bucketFiles(c.env.FILES) } as const;
}

export async function uploadTaskFile(c: Context<AppEnv>): Promise<Response> {
  const got = ready(c);
  if ('refused' in got) return got.refused;
  const asked = askedOf(c);
  if (asked === null) return refuse(c, 'malformed_command');
  const refusal = await taskWriteRefusal(got.db, got.reader, asked.taskId);
  if (refusal !== null) return refuse(c, refusal);
  const bytes = await boundedBytes(c.req.raw, MAX_FILE_BYTES);
  if (bytes === null) return refuse(c, 'file_too_large');
  const upload = {
    ...asked,
    name: c.req.query('name') ?? 'file',
    contentType: mediaType(c.req.raw),
    bytes,
  };
  const result = await storeTaskFile(got.db, got.store, got.reader, upload);
  if (!result.ok) return refuse(c, result.reason);
  c.set('outcome', 'accepted');
  return c.json(taskFileReplySchema.parse({ status: 'accepted', file: result.file }), 200);
}

export async function downloadTaskFile(c: Context<AppEnv>): Promise<Response> {
  const got = ready(c);
  if ('refused' in got) return got.refused;
  const fileId = z.uuid().safeParse(c.req.param('fileId'));
  const served = fileId.success
    ? await serveTaskFile(got.db, got.store, got.reader, fileId.data)
    : null;
  if (served === null) return refuse(c, 'file_not_found');
  c.set('outcome', 'accepted');
  return servedResponse(c.req.header('range') ?? null, served);
}

export async function deleteTaskFile(c: Context<AppEnv>): Promise<Response> {
  const got = ready(c);
  if ('refused' in got) return got.refused;
  const asked = askedOf(c);
  if (asked === null) return refuse(c, 'malformed_command');
  const refusal = await removeTaskFile(got.db, got.store, got.reader, asked);
  if (refusal !== null) return refuse(c, refusal);
  c.set('outcome', 'accepted');
  return c.json({ status: 'accepted' }, 200);
}
