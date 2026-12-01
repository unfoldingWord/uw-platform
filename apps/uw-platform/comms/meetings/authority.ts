import { and, eq, isNotNull } from 'drizzle-orm';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { meetingRecordings } from '@uw/db/schema';
import { personActing, personIdOf } from '../../measures/authority.ts';
import type { MeetingRow } from './store.ts';

type Watched = { readonly watchedBy: string; readonly jdArea: string };
type Created = { readonly createdBy: string; readonly jdArea: string };

async function writerActing(
  db: Executor,
  identity: string,
  area: string,
  at: Date,
): Promise<Principal | null> {
  const personId = personIdOf(identity);
  if (personId === null) return null;
  const actor = await personActing(db, personId, at);
  if (actor === null) return null;
  return can(actor, 'write', { kind: 'area', area }, at) ? actor : null;
}

export function watcherActing(db: Executor, source: Watched, at: Date): Promise<Principal | null> {
  return writerActing(db, source.watchedBy, source.jdArea, at);
}

export async function meetingActing(
  db: Executor,
  meeting: Created,
  watcher: Watched | null,
  at: Date,
): Promise<Principal | null> {
  const creator = await writerActing(db, meeting.createdBy, meeting.jdArea, at);
  if (creator !== null || watcher === null) return creator;
  return writerActing(db, watcher.watchedBy, meeting.jdArea, at);
}

export function holdsRecordingSource(
  actor: Principal,
  hostEmail: string | null,
  at: Date,
): boolean {
  if (actor.kind !== 'person') return false;
  if (can(actor, 'admin', { kind: 'org' }, at)) return true;
  if (hostEmail === null || actor.email === null) return false;
  return actor.email.toLowerCase() === hostEmail.toLowerCase();
}

export async function recordingSourceHolds(
  db: Executor,
  meeting: MeetingRow,
  at: Date,
): Promise<boolean> {
  const attachments = await db
    .selectDistinct({ by: meetingRecordings.attachedBy, hostEmail: meetingRecordings.hostEmail })
    .from(meetingRecordings)
    .where(
      and(
        eq(meetingRecordings.meetingPageId, meeting.pageId),
        isNotNull(meetingRecordings.attachedBy),
      ),
    );
  for (const attachment of attachments) {
    const by =
      attachment.by === null ? null : await writerActing(db, attachment.by, meeting.jdArea, at);
    if (by === null || !holdsRecordingSource(by, attachment.hostEmail, at)) return false;
  }
  return true;
}
