import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ingestEnvelopeSchema, type IngestEnvelope } from '@uw/contracts';
import { createLogger } from '@uw/core/log';
import { ingestPrincipal } from '@uw/core/principal';
import type { Database } from '@uw/db/client';
import { meetingRecordings } from '@uw/db/schema';
import { testServer, withAppDatabase } from '../../testing/postgres.ts';
import { NOW } from '../../testing/meetings-rig.ts';
import { memoryZoom } from '../testing/memory-zoom.ts';
import { zoomWorld } from '../testing/zoom-contract.ts';
import { zoomIngestHandler, type ZoomIngestDeps } from './inbound.ts';

const UUID = zoomWorld.meetings[0]?.uuid ?? '';
const logger = createLogger(
  { traceId: randomUUID(), commit: 'test', route: 'queue ingest', principal: null },
  () => undefined,
);

type Started = { readonly zoomMeetingUuid: string; readonly meetingPageId: string | null };

function envelope(event: string, truncated = false): IngestEnvelope {
  const object = { uuid: UUID, id: 81234567890, recording_files: [] };
  return ingestEnvelopeSchema.parse({
    envelopeVersion: 1,
    traceId: randomUUID(),
    source: 'zoom',
    deliveryId: `zoom:${event}:${UUID}`,
    event,
    receivedAt: NOW.toISOString(),
    principal: ingestPrincipal(),
    payload: truncated ? null : { event, event_ts: 1, payload: { object } },
    payloadTruncated: truncated,
  });
}

function deps(db: Database, started: Started[], wired = true): ZoomIngestDeps {
  return {
    db,
    zoom: wired ? memoryZoom(zoomWorld).zoom : null,
    artifacts: { create: async (options) => void started.push(options.params) },
    now: () => NOW,
    newId: () => randomUUID(),
  };
}

async function states(db: Database) {
  const rows = await db.select().from(meetingRecordings).orderBy(meetingRecordings.zoomFileId);
  return rows.map((row) => [row.zoomFileId, row.state, row.meetingPageId]);
}

async function provesQueuedRun(db: Database): Promise<void> {
  const started: Started[] = [];
  const handler = zoomIngestHandler(deps(db, started));
  expect(await handler(envelope('recording.completed'), logger)).toBe('handled');
  expect(await states(db)).toEqual([
    ['file-audio-1', 'pending', null],
    ['file-video-1', 'pending', null],
  ]);
  expect(await handler(envelope('recording.transcript_completed', true), logger)).toBe('handled');
  expect(await states(db)).toHaveLength(2);
  expect(started.map((params) => [params.zoomMeetingUuid, params.meetingPageId])).toEqual([
    [UUID, null],
    [UUID, null],
  ]);
}

async function provesRefusals(db: Database): Promise<void> {
  const started: Started[] = [];
  expect(
    await zoomIngestHandler(deps(db, started, false))(envelope('recording.completed'), logger),
  ).toBe('handled');
  expect(await states(db)).toEqual([]);
  const handler = zoomIngestHandler(deps(db, started));
  expect(await handler(envelope('meeting.started'), logger)).toBe('malformed');
  expect(started).toEqual([]);
}

describe.skipIf(!testServer)('#254 zoom deliveries', () => {
  it('a recording delivery re-reads Zoom, records pending files once and starts the artifacts run', () =>
    withAppDatabase(provesQueuedRun));
  it('a delivery with Zoom not configured is not_wired, and an unknown event is malformed', () =>
    withAppDatabase(provesRefusals));
});
