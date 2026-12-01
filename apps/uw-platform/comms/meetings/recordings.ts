import { and, asc, eq, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { MAX_RECORDING_BYTES, type RecordingState } from '@uw/contracts';
import type { Executor } from '@uw/db/client';
import { meetingRecordings } from '@uw/db/schema';
import type { ZoomFile, ZoomRecordingSet } from '../zoom/client.ts';

export type RecordingRow = typeof meetingRecordings.$inferSelect;

export type PublishedCopy = {
  readonly r2Key: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly at: Date;
};

export type RecordingChange = { readonly state: 'not_wired' };

export type ReleasedCopy =
  { readonly state: 'too_large' } | { readonly state: 'failed'; readonly failureReason: string };

export const COPY_LEASE_MS = 35 * 60 * 1000;

const COPYABLE: readonly RecordingState[] = ['pending', 'copying', 'failed', 'not_wired'];

function copied(file: ZoomFile): file is ZoomFile & { readonly kind: 'video' | 'audio' } {
  return file.kind === 'video' || file.kind === 'audio';
}

function rowOf(set: ZoomRecordingSet, file: ZoomFile, made: { id: string; at: Date }) {
  const from = file.startedAt ?? set.startedAt ?? made.at;
  const to = file.endedAt !== null && file.endedAt >= from ? file.endedAt : from;
  const oversize = file.bytes !== null && file.bytes > MAX_RECORDING_BYTES;
  return {
    id: made.id,
    zoomMeetingUuid: set.uuid,
    zoomFileId: file.fileId,
    fileKind: file.kind === 'video' ? 'video' : 'audio',
    contentType: file.contentType,
    bytes: oversize ? null : file.bytes,
    state: oversize ? 'too_large' : 'pending',
    hostEmail: set.hostEmail,
    recordedFrom: from,
    recordedTo: to,
  };
}

export async function upsertPendingRecordings(
  db: Executor,
  set: ZoomRecordingSet,
  made: { readonly newId: () => string; readonly at: Date },
): Promise<number> {
  const rows = set.files
    .filter(copied)
    .map((file) => rowOf(set, file, { id: made.newId(), at: made.at }));
  if (rows.length === 0) return 0;
  const inserted = await db
    .insert(meetingRecordings)
    .values(rows)
    .onConflictDoNothing()
    .returning({ id: meetingRecordings.id });
  return inserted.length;
}

export async function attachRecordings(
  db: Executor,
  zoomMeetingUuid: string,
  meetingPageId: string,
): Promise<void> {
  await db
    .update(meetingRecordings)
    .set({ meetingPageId })
    .where(
      and(
        eq(meetingRecordings.zoomMeetingUuid, zoomMeetingUuid),
        isNull(meetingRecordings.meetingPageId),
      ),
    );
}

export async function recordingById(db: Executor, id: string): Promise<RecordingRow | null> {
  const [row] = await db.select().from(meetingRecordings).where(eq(meetingRecordings.id, id));
  return row ?? null;
}

export async function recordingsOfZoom(db: Executor, uuid: string): Promise<RecordingRow[]> {
  return db
    .select()
    .from(meetingRecordings)
    .where(eq(meetingRecordings.zoomMeetingUuid, uuid))
    .orderBy(asc(meetingRecordings.zoomFileId));
}

export async function recordingsOfMeeting(db: Executor, pageId: string): Promise<RecordingRow[]> {
  return db
    .select()
    .from(meetingRecordings)
    .where(eq(meetingRecordings.meetingPageId, pageId))
    .orderBy(asc(meetingRecordings.fileKind), asc(meetingRecordings.zoomFileId));
}

export async function copyableOf(db: Executor, uuid: string): Promise<RecordingRow[]> {
  return db
    .select()
    .from(meetingRecordings)
    .where(
      and(
        eq(meetingRecordings.zoomMeetingUuid, uuid),
        inArray(meetingRecordings.state, [...COPYABLE]),
      ),
    )
    .orderBy(asc(meetingRecordings.zoomFileId));
}

export async function unmatchedZoomUuids(db: Executor, limit: number): Promise<string[]> {
  const rows = await db
    .selectDistinct({ uuid: meetingRecordings.zoomMeetingUuid })
    .from(meetingRecordings)
    .where(isNull(meetingRecordings.meetingPageId))
    .orderBy(asc(meetingRecordings.zoomMeetingUuid))
    .limit(limit);
  return rows.map((row) => row.uuid);
}

function leaseFree(at: Date) {
  return or(isNull(meetingRecordings.copyLeaseUntil), lte(meetingRecordings.copyLeaseUntil, at));
}

export async function changeRecording(
  db: Executor,
  id: string,
  change: RecordingChange,
  at: Date,
): Promise<boolean> {
  const rows = await db
    .update(meetingRecordings)
    .set({ state: change.state, failureReason: null, copyAttempt: null, copyLeaseUntil: null })
    .where(and(eq(meetingRecordings.id, id), ne(meetingRecordings.state, 'stored'), leaseFree(at)))
    .returning({ id: meetingRecordings.id });
  return rows.length === 1;
}

export async function claimCopy(
  db: Executor,
  id: string,
  claim: { readonly attempt: string; readonly at: Date },
): Promise<boolean> {
  const rows = await db
    .update(meetingRecordings)
    .set({
      state: 'copying',
      failureReason: null,
      copyAttempt: claim.attempt,
      copyLeaseUntil: new Date(claim.at.getTime() + COPY_LEASE_MS),
    })
    .where(
      and(
        eq(meetingRecordings.id, id),
        inArray(meetingRecordings.state, [...COPYABLE]),
        leaseFree(claim.at),
      ),
    )
    .returning({ id: meetingRecordings.id });
  return rows.length === 1;
}

function heldBy(id: string, attempt: string) {
  return and(
    eq(meetingRecordings.id, id),
    eq(meetingRecordings.copyAttempt, attempt),
    ne(meetingRecordings.state, 'stored'),
  );
}

export async function publishCopy(
  db: Executor,
  id: string,
  attempt: string,
  stored: PublishedCopy,
): Promise<boolean> {
  const { r2Key, sha256, bytes, at } = stored;
  const rows = await db
    .update(meetingRecordings)
    .set({
      state: 'stored',
      r2Key,
      sha256,
      bytes,
      storedAt: at,
      failureReason: null,
      copyAttempt: null,
      copyLeaseUntil: null,
    })
    .where(heldBy(id, attempt))
    .returning({ id: meetingRecordings.id });
  return rows.length === 1;
}

export async function releaseCopy(
  db: Executor,
  id: string,
  attempt: string,
  change: ReleasedCopy,
): Promise<boolean> {
  const failureReason = change.state === 'failed' ? change.failureReason : null;
  const rows = await db
    .update(meetingRecordings)
    .set({ state: change.state, failureReason, copyAttempt: null, copyLeaseUntil: null })
    .where(heldBy(id, attempt))
    .returning({ id: meetingRecordings.id });
  return rows.length === 1;
}

export async function retryableRecording(db: Executor, id: string): Promise<boolean> {
  const rows = await db
    .update(meetingRecordings)
    .set({ state: 'pending', failureReason: null })
    .where(
      and(
        eq(meetingRecordings.id, id),
        sql`${meetingRecordings.state} IN ('failed', 'not_wired', 'copying')`,
      ),
    )
    .returning({ id: meetingRecordings.id });
  return rows.length === 1;
}
