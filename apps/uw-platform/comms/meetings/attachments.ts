import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { advisoryLock, zoomRecordingKey } from '@uw/db/advisory-locks';
import type { Database, Executor, Transaction } from '@uw/db/client';
import { meetingRecordings } from '@uw/db/schema';
import type { ZoomRecordingSet } from '../zoom/client.ts';
import { recordingSourceHolds } from './authority.ts';
import { attachRecordings } from './recordings.ts';
import { meetingByPage, meetingByZoom, setZoomKeys, type MeetingRow } from './store.ts';

export type ZoomAttachment = { readonly winner: true } | { readonly conflict: string };

type Joined = { readonly meetingPageId: string; readonly attachedBy: string | null };

async function joinedRows(db: Executor, zoomMeetingUuid: string): Promise<Joined[]> {
  const rows = await db
    .selectDistinct({
      meetingPageId: meetingRecordings.meetingPageId,
      attachedBy: meetingRecordings.attachedBy,
    })
    .from(meetingRecordings)
    .where(
      and(
        eq(meetingRecordings.zoomMeetingUuid, zoomMeetingUuid),
        isNotNull(meetingRecordings.meetingPageId),
      ),
    );
  return rows.flatMap((row) =>
    row.meetingPageId === null
      ? []
      : [{ meetingPageId: row.meetingPageId, attachedBy: row.attachedBy }],
  );
}

function elsewhere(joined: readonly Joined[], meetingPageId: string): string | null {
  return joined.find((row) => row.meetingPageId !== meetingPageId)?.meetingPageId ?? null;
}

export async function attachZoomRecording(
  tx: Transaction,
  zoomMeetingUuid: string,
  meetingPageId: string,
  by: string,
): Promise<ZoomAttachment> {
  await tx.execute(advisoryLock(zoomRecordingKey(zoomMeetingUuid)));
  await tx
    .update(meetingRecordings)
    .set({ meetingPageId, attachedBy: by })
    .where(
      and(
        eq(meetingRecordings.zoomMeetingUuid, zoomMeetingUuid),
        isNull(meetingRecordings.meetingPageId),
      ),
    );
  const joined = await joinedRows(tx, zoomMeetingUuid);
  const other = elsewhere(joined, meetingPageId);
  if (other !== null) return { conflict: other };
  return joined.length > 0 ? { winner: true } : { conflict: meetingPageId };
}

function attachedHere(joined: readonly Joined[], meetingPageId: string): boolean {
  return (
    elsewhere(joined, meetingPageId) === null &&
    joined.some((row) => row.meetingPageId === meetingPageId && row.attachedBy !== null)
  );
}

export async function hintedMeeting(
  db: Executor,
  set: ZoomRecordingSet,
  hint: string,
  at: Date,
): Promise<MeetingRow | null | 'not_permitted'> {
  const meeting = await meetingByPage(db, hint);
  if (meeting === null) return null;
  const keys = { uuid: set.uuid, meetingId: set.meetingId, startedAt: set.startedAt };
  if ((await meetingByZoom(db, keys))?.pageId === meeting.pageId) return meeting;
  if (!attachedHere(await joinedRows(db, set.uuid), meeting.pageId)) return 'not_permitted';
  return (await recordingSourceHolds(db, meeting, at)) ? meeting : 'not_permitted';
}

export async function joinZoomRecording(
  db: Database,
  set: ZoomRecordingSet,
  meeting: MeetingRow,
): Promise<'joined' | 'conflict'> {
  return db.transaction(async (tx) => {
    await tx.execute(advisoryLock(zoomRecordingKey(set.uuid)));
    if (elsewhere(await joinedRows(tx, set.uuid), meeting.pageId) !== null) return 'conflict';
    const keys = { uuid: set.uuid, meetingId: set.meetingId, startedAt: set.startedAt };
    await setZoomKeys(tx, meeting.pageId, keys);
    await attachRecordings(tx, set.uuid, meeting.pageId);
    return 'joined';
  });
}
