import { randomUUID } from 'node:crypto';
import type { Database } from '@uw/db/client';
import { createApp } from '../app.tsx';
import { noGateGitHub } from '../commands/person-deps.ts';
import {
  attachRecordings,
  claimCopy,
  publishCopy,
  recordingsOfMeeting,
  upsertPendingRecordings,
} from '../comms/meetings/recordings.ts';
import { recordingKey } from '../comms/recordings/store.ts';
import type { FilesBucket } from '../env.ts';
import { createAccessFixture, fixtureAccessEnv, type AccessFixture } from './access-keys.ts';
import { postgresDeps } from './postgres.ts';

let fixture: Promise<AccessFixture> | null = null;

export type CommsRequest = {
  readonly env?: Readonly<Record<string, unknown>>;
  readonly headers?: Readonly<Record<string, string>>;
  readonly json?: unknown;
};

export async function requestAs(
  db: Database,
  email: string,
  path: string,
  request: CommsRequest = {},
): Promise<Response> {
  fixture ??= createAccessFixture();
  const keys = await fixture;
  const token = await keys.sign({ email });
  const app = createApp(postgresDeps(db, keys), noGateGitHub);
  const headers = { 'cf-access-jwt-assertion': token, ...(request.headers ?? {}) };
  const init =
    request.json === undefined
      ? { headers }
      : {
          method: 'POST',
          headers: {
            ...headers,
            'content-type': 'application/json',
            'sec-fetch-site': 'same-origin',
          },
          body: JSON.stringify(request.json),
        };
  return app.request(path, init, { ...fixtureAccessEnv, ...(request.env ?? {}) });
}

const RECORDED = new Date('2026-11-20T15:00:00.000Z');

export async function seedStoredRecording(
  db: Database,
  meetingPageId: string,
  bucket: FilesBucket,
  bytes: Uint8Array,
): Promise<string> {
  const uuid = `zoom-${randomUUID()}`;
  await upsertPendingRecordings(
    db,
    {
      uuid,
      meetingId: '84219375520',
      hostEmail: null,
      topic: null,
      startedAt: RECORDED,
      files: [
        {
          fileId: `file-${randomUUID()}`,
          kind: 'audio',
          contentType: 'audio/mp4',
          bytes: bytes.byteLength,
          recordingType: 'audio_only',
          startedAt: RECORDED,
          endedAt: RECORDED,
        },
      ],
    },
    { newId: () => randomUUID(), at: RECORDED },
  );
  await attachRecordings(db, uuid, meetingPageId);
  const [row] = await recordingsOfMeeting(db, meetingPageId);
  if (row === undefined) throw new Error('the recording was seeded');
  const attempt = randomUUID();
  const key = recordingKey(meetingPageId, row.id, attempt);
  await bucket.put(key, bytes, { httpMetadata: { contentType: 'audio/mp4' } });
  if (!(await claimCopy(db, row.id, { attempt, at: RECORDED })))
    throw new Error('the seeded recording was claimed');
  const stored = { r2Key: key, sha256: '0'.repeat(64), bytes: bytes.byteLength, at: RECORDED };
  if (!(await publishCopy(db, row.id, attempt, stored)))
    throw new Error('the seeded recording was published');
  return row.id;
}
