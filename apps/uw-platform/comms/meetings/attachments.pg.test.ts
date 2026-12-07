import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Principal } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { meetingRecordings, meetings, roleGrants } from '@uw/db/schema';
import { seedPage } from '@uw/db/test-seed';
import { AREA, NOW, emailOf, idOf, rigOf } from '../../testing/meetings-rig.ts';
import { testServer, withAppDatabase } from '../../testing/postgres.ts';
import type { ZoomRecordingSet } from '../zoom/client.ts';
import { hintedMeeting, joinZoomRecording } from './attachments.ts';
import { meetingByPage, type MeetingRow } from './store.ts';

const UUID = 'hint-uuid==';

const set: ZoomRecordingSet = {
  uuid: UUID,
  meetingId: '81234567890',
  hostEmail: null,
  topic: 'Translation sync',
  startedAt: new Date('2026-11-20T15:20:00.000Z'),
  files: [],
};

async function meetingBy(db: Database, actor: Principal): Promise<MeetingRow> {
  const pageId = randomUUID();
  await seedPage(db, {
    id: pageId,
    type: 'meeting',
    status: 'active',
    jdArea: AREA,
    slug: `meeting-${pageId.slice(0, 8)}`,
    title: 'Translation sync',
    bodyMd: '',
    frontmatter: { timeZone: null },
  });
  await db.insert(meetings).values({
    pageId,
    jdArea: AREA,
    startsAt: new Date('2026-12-20T15:00:00.000Z'),
    endsAt: new Date('2026-12-20T16:00:00.000Z'),
    createdBy: actor.identity,
    createdAt: NOW,
  });
  const row = await meetingByPage(db, pageId);
  if (row === null) throw new Error('the meeting exists');
  return row;
}

type Seeded = {
  readonly fileId: string;
  readonly meetingPageId: string | null;
  readonly attachedBy: string | null;
  readonly hostEmail: string;
};

async function seedRow(db: Database, seeded: Seeded): Promise<void> {
  await db.insert(meetingRecordings).values({
    id: randomUUID(),
    meetingPageId: seeded.meetingPageId,
    attachedBy: seeded.attachedBy,
    zoomMeetingUuid: UUID,
    zoomFileId: seeded.fileId,
    fileKind: 'audio',
    contentType: 'audio/mp4',
    bytes: 10,
    state: 'pending',
    hostEmail: seeded.hostEmail,
    recordedFrom: new Date('2026-11-20T15:00:00.000Z'),
    recordedTo: new Date('2026-11-20T16:00:00.000Z'),
  });
}

async function hinted(db: Database, hint: string) {
  const found = await hintedMeeting(db, set, hint, NOW);
  return found === null || found === 'not_permitted' ? found : found.pageId;
}

async function provesHintTrust(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const unrelated = await meetingBy(db, rig.ana);
  expect(await hinted(db, randomUUID())).toBeNull();
  expect(await hinted(db, unrelated.pageId)).toBe('not_permitted');
  const keyed = await meetingBy(db, rig.ana);
  await db.update(meetings).set({ zoomMeetingUuid: UUID }).where(eq(meetings.pageId, keyed.pageId));
  expect(await hinted(db, keyed.pageId)).toBe(keyed.pageId);
  expect(await hinted(db, unrelated.pageId)).toBe('not_permitted');
}

async function provesAttacherHolds(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const meeting = await meetingBy(db, rig.ana);
  const host = emailOf(rig.ben);
  const by = rig.ben.identity;
  await seedRow(db, {
    fileId: 'f-1',
    meetingPageId: meeting.pageId,
    attachedBy: by,
    hostEmail: host,
  });
  await seedRow(db, {
    fileId: 'f-2',
    meetingPageId: meeting.pageId,
    attachedBy: by,
    hostEmail: host,
  });
  expect(await hinted(db, meeting.pageId)).toBe(meeting.pageId);
  await db
    .update(meetingRecordings)
    .set({ hostEmail: emailOf(rig.vic) })
    .where(eq(meetingRecordings.zoomFileId, 'f-2'));
  expect(await hinted(db, meeting.pageId)).toBe('not_permitted');
  await db
    .update(meetingRecordings)
    .set({ hostEmail: host })
    .where(eq(meetingRecordings.zoomFileId, 'f-2'));
  expect(await hinted(db, meeting.pageId)).toBe(meeting.pageId);
  await db
    .update(roleGrants)
    .set({ revokedAt: new Date('2026-06-01T00:00:00.000Z') })
    .where(eq(roleGrants.personId, idOf(rig.ben)));
  expect(await hinted(db, meeting.pageId)).toBe('not_permitted');
}

async function provesSplitRefused(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const first = await meetingBy(db, rig.ana);
  const second = await meetingBy(db, rig.ana);
  const host = emailOf(rig.ben);
  const by = rig.ben.identity;
  await seedRow(db, {
    fileId: 'f-1',
    meetingPageId: first.pageId,
    attachedBy: by,
    hostEmail: host,
  });
  await seedRow(db, {
    fileId: 'f-2',
    meetingPageId: second.pageId,
    attachedBy: by,
    hostEmail: host,
  });
  await seedRow(db, { fileId: 'f-3', meetingPageId: null, attachedBy: null, hostEmail: host });
  expect(await hinted(db, first.pageId)).toBe('not_permitted');
  expect(await joinZoomRecording(db, set, first)).toBe('conflict');
  const after = await meetingByPage(db, first.pageId);
  expect(after?.zoomMeetingUuid).toBeNull();
  const [loose] = await db
    .select()
    .from(meetingRecordings)
    .where(eq(meetingRecordings.zoomFileId, 'f-3'));
  expect(loose?.meetingPageId).toBeNull();
}

async function provesJoinWholeUuid(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const meeting = await meetingBy(db, rig.ana);
  const host = emailOf(rig.ben);
  await seedRow(db, { fileId: 'f-1', meetingPageId: null, attachedBy: null, hostEmail: host });
  await seedRow(db, { fileId: 'f-2', meetingPageId: null, attachedBy: null, hostEmail: host });
  expect(await joinZoomRecording(db, set, meeting)).toBe('joined');
  expect((await meetingByPage(db, meeting.pageId))?.zoomMeetingUuid).toBe(UUID);
  const rows = await db.select().from(meetingRecordings);
  expect(rows.map((row) => [row.meetingPageId, row.attachedBy])).toEqual([
    [meeting.pageId, null],
    [meeting.pageId, null],
  ]);
  expect(await joinZoomRecording(db, set, meeting)).toBe('joined');
}

describe.skipIf(!testServer)(
  'a run trusts its meeting hint only from the Zoom keys or a holding attacher',
  () => {
    it('a hint with no meeting is null, an unrelated meeting is not_permitted, the Zoom-keyed meeting is trusted', () =>
      withAppDatabase(provesHintTrust));
    it('an attached meeting is trusted only while its attacher is the host or an org admin and still writes the area', () =>
      withAppDatabase(provesAttacherHolds));
    it('a Zoom meeting split across two meetings is trusted for neither and joins nothing more', () =>
      withAppDatabase(provesSplitRefused));
    it('joining keys the meeting and attaches every unjoined file of the Zoom meeting', () =>
      withAppDatabase(provesJoinWholeUuid));
  },
);
