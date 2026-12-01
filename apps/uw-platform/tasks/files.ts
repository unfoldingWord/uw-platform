import { and, asc, eq } from 'drizzle-orm';
import { taskFileSchema, type ErrorReason, type TaskFile } from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { taskFiles, tasks } from '@uw/db/schema';
import type { FileStore } from '../pages/file-store.ts';
import { sha256Of, shapeRefusal } from '../pages/files.ts';

type Reader = { readonly actor: Principal; readonly at: Date };
type Row = typeof taskFiles.$inferSelect;

export type TaskUpload = {
  readonly fileId: string;
  readonly taskId: string;
  readonly name: string;
  readonly contentType: string;
  readonly bytes: Uint8Array;
};

export type TaskFileResult =
  | { readonly ok: true; readonly file: TaskFile }
  | { readonly ok: false; readonly reason: ErrorReason };

export type ServedTaskFile = {
  readonly file: { readonly name: string; readonly contentType: string; readonly sha256: string };
  readonly bytes: Uint8Array;
};

function taskFilePath(fileId: string): string {
  return `/api/collections/tasks/files/${fileId}`;
}

function keyOf(row: Pick<Row, 'taskId' | 'id'>): string {
  return `tasks/${row.taskId}/${row.id}`;
}

function recordOf(row: Row): TaskFile {
  return taskFileSchema.parse({
    id: row.id,
    taskId: row.taskId,
    name: row.name,
    contentType: row.contentType,
    size: row.size,
    uploadedBy: row.uploadedBy,
    createdAt: row.createdAt.toISOString(),
    url: taskFilePath(row.id),
  });
}

async function areaOf(db: Executor, taskId: string): Promise<string | null> {
  const [task] = await db.select({ area: tasks.jdArea }).from(tasks).where(eq(tasks.id, taskId));
  return task?.area ?? null;
}

export async function taskWriteRefusal(
  db: Executor,
  reader: Reader,
  taskId: string,
): Promise<ErrorReason | null> {
  const area = await areaOf(db, taskId);
  const scope = { kind: 'area', area: area ?? '' } as const;
  if (area === null || !can(reader.actor, 'read', scope, reader.at)) return 'row_not_found';
  return can(reader.actor, 'write', scope, reader.at) ? null : 'not_permitted';
}

async function heldFile(db: Executor, store: FileStore, upload: TaskUpload, sha256: string) {
  const [held] = await db.select().from(taskFiles).where(eq(taskFiles.id, upload.fileId));
  if (held === undefined || held.taskId !== upload.taskId) {
    return { ok: false as const, reason: 'malformed_command' as const };
  }
  if (held.sha256 === sha256 && (await store.get(keyOf(held))) === null) {
    await store.put(keyOf(held), { bytes: upload.bytes, contentType: held.contentType });
  }
  return { ok: true as const, file: recordOf(held) };
}

export async function storeTaskFile(
  db: Executor,
  store: FileStore,
  reader: Reader,
  upload: TaskUpload,
): Promise<TaskFileResult> {
  const shape = shapeRefusal(upload);
  if (shape !== null) return { ok: false, reason: shape };
  const refusal = await taskWriteRefusal(db, reader, upload.taskId);
  if (refusal !== null) return { ok: false, reason: refusal };
  const sha256 = await sha256Of(upload.bytes);
  const [row] = await db
    .insert(taskFiles)
    .values({
      id: upload.fileId,
      taskId: upload.taskId,
      name: upload.name.trim(),
      contentType: upload.contentType,
      size: upload.bytes.byteLength,
      sha256,
      uploadedBy: reader.actor.identity,
      createdAt: reader.at,
    })
    .onConflictDoNothing({ target: taskFiles.id })
    .returning();
  if (row === undefined) return heldFile(db, store, upload, sha256);
  await store.put(keyOf(row), { bytes: upload.bytes, contentType: row.contentType });
  return { ok: true, file: recordOf(row) };
}

export async function serveTaskFile(
  db: Executor,
  store: FileStore,
  reader: Reader,
  fileId: string,
): Promise<ServedTaskFile | null> {
  const [found] = await db
    .select({ file: taskFiles, area: tasks.jdArea })
    .from(taskFiles)
    .innerJoin(tasks, eq(tasks.id, taskFiles.taskId))
    .where(eq(taskFiles.id, fileId));
  if (found === undefined) return null;
  if (!can(reader.actor, 'read', { kind: 'area', area: found.area }, reader.at)) return null;
  const stored = await store.get(keyOf(found.file));
  return stored === null ? null : { file: found.file, bytes: stored.bytes };
}

export async function removeTaskFile(
  db: Executor,
  store: FileStore,
  reader: Reader,
  found: { readonly taskId: string; readonly fileId: string },
): Promise<ErrorReason | null> {
  const refusal = await taskWriteRefusal(db, reader, found.taskId);
  if (refusal !== null) return refusal;
  const [gone] = await db
    .delete(taskFiles)
    .where(and(eq(taskFiles.id, found.fileId), eq(taskFiles.taskId, found.taskId)))
    .returning();
  if (gone === undefined) return 'file_not_found';
  await store.remove(keyOf(gone));
  return null;
}

export async function filesOfTask(
  db: Executor,
  reader: Reader,
  taskId: string,
): Promise<readonly TaskFile[]> {
  const area = await areaOf(db, taskId);
  if (area === null || !can(reader.actor, 'read', { kind: 'area', area }, reader.at)) return [];
  const rows = await db
    .select()
    .from(taskFiles)
    .where(eq(taskFiles.taskId, taskId))
    .orderBy(asc(taskFiles.createdAt), asc(taskFiles.id));
  return rows.map(recordOf);
}
