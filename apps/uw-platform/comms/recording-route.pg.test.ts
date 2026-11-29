import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Database } from '@uw/db/client';
import { recordingBucket } from './testing/recording-bucket.ts';
import { seedMeeting } from '../testing/assist-rig.ts';
import { personWith } from '../testing/collections.ts';
import { requestAs, seedStoredRecording } from '../testing/comms-pages.ts';
import { emailOf, rigOf } from '../testing/meetings-rig.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';

const BYTES = Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);

async function recordingWorld(db: Database) {
  const rig = await rigOf(db);
  const meeting = await seedMeeting(db, rig.ana, [rig.ben]);
  const bucket = recordingBucket();
  const recordingId = await seedStoredRecording(db, meeting.meetingPageId, bucket, BYTES);
  const path = `/meetings/${meeting.meetingPageId}/recordings/${recordingId}`;
  return { rig, meeting, bucket, recordingId, path };
}

async function servesTheWholeRecordingAndARange(db: Database): Promise<void> {
  const world = await recordingWorld(db);
  const env = { FILES: world.bucket };
  const whole = await requestAs(db, emailOf(world.rig.vic), world.path, { env });
  expect(whole.status).toBe(200);
  expect(whole.headers.get('content-type')).toBe('audio/mp4');
  expect(whole.headers.get('accept-ranges')).toBe('bytes');
  expect(whole.headers.get('content-length')).toBe('10');
  expect([...new Uint8Array(await whole.arrayBuffer())]).toEqual([...BYTES]);
  const headers = { range: 'bytes=2-5' };
  const part = await requestAs(db, emailOf(world.rig.vic), world.path, { env, headers });
  expect(part.status).toBe(206);
  expect(part.headers.get('content-range')).toBe('bytes 2-5/10');
  expect(part.headers.get('content-length')).toBe('4');
  expect([...new Uint8Array(await part.arrayBuffer())]).toEqual([2, 3, 4, 5]);
  const open = { range: 'bytes=7-' };
  const tail = await requestAs(db, emailOf(world.rig.vic), world.path, { env, headers: open });
  expect(tail.headers.get('content-range')).toBe('bytes 7-9/10');
  expect([...new Uint8Array(await tail.arrayBuffer())]).toEqual([7, 8, 9]);
  const past = { range: 'bytes=20-30' };
  const outside = await requestAs(db, emailOf(world.rig.vic), world.path, { env, headers: past });
  expect(outside.status).toBe(416);
  expect(outside.headers.get('content-range')).toBe('bytes */10');
}

async function refusesAReaderOutsideTheAreaAndAnUnknownRecording(db: Database): Promise<void> {
  const world = await recordingWorld(db);
  const env = { FILES: world.bucket };
  const outsider = await personWith(db, 'oz', [{ role: 'editor', area: '20-29' }]);
  const refused = await requestAs(db, emailOf(outsider), world.path, { env });
  expect(refused.status).toBe(404);
  expect(refused.headers.get('content-type')).not.toBe('audio/mp4');
  const unknown = `/meetings/${world.meeting.meetingPageId}/recordings/${randomUUID()}`;
  expect((await requestAs(db, emailOf(world.rig.vic), unknown, { env })).status).toBe(404);
  const notId = `/meetings/${world.meeting.meetingPageId}/recordings/x`;
  expect((await requestAs(db, emailOf(world.rig.vic), notId, { env })).status).toBe(404);
  const unwired = await requestAs(db, emailOf(world.rig.vic), world.path);
  expect(unwired.status).toBe(404);
  expect(await unwired.json()).toMatchObject({ reason: 'not_wired' });
}

describe.skipIf(!testServer)('#254 the recording route', () => {
  it('recording route checks read and serves ranges', () =>
    withAppDatabase(servesTheWholeRecordingAndARange));

  it('recording route refuses a reader outside the area, an unknown recording and no bucket', () =>
    withAppDatabase(refusesAReaderOutsideTheAreaAndAnUnknownRecording));
});
