import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { readPage } from '../../pages/store.ts';
import { recordingById } from '../meetings/recordings.ts';
import { meetingByPage } from '../meetings/store.ts';

export type ServedRecording = {
  readonly r2Key: string;
  readonly contentType: string;
  readonly kind: string;
};

export async function servedRecording(
  db: Executor,
  actor: Principal,
  place: { readonly meetingPageId: string; readonly recordingId: string },
  at: Date,
): Promise<ServedRecording | null> {
  const meeting = await meetingByPage(db, place.meetingPageId);
  if (meeting === null || !can(actor, 'read', { kind: 'area', area: meeting.jdArea }, at)) {
    return null;
  }
  if ((await readPage(db, actor, meeting.pageId, at)) === null) return null;
  const recording = await recordingById(db, place.recordingId);
  if (recording?.state !== 'stored' || recording.meetingPageId !== meeting.pageId) return null;
  if (recording.r2Key === null) return null;
  return {
    r2Key: recording.r2Key,
    contentType: recording.contentType,
    kind: recording.fileKind,
  };
}
