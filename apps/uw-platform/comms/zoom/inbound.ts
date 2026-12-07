import { z } from 'zod';
import type { IngestEnvelope } from '@uw/contracts';
import type { Executor } from '@uw/db/client';
import type { IngestHandler } from '../../queue/consumer.ts';
import { upsertPendingRecordings } from '../meetings/recordings.ts';
import { meetingByZoom } from '../meetings/store.ts';
import type { ZoomRecordings } from './client.ts';

export type ArtifactsStarter = {
  create(options: {
    readonly id: string;
    readonly params: {
      readonly zoomMeetingUuid: string;
      readonly meetingPageId: string | null;
      readonly traceId: string;
    };
  }): Promise<unknown>;
};

export type ZoomIngestDeps = {
  readonly db: Executor;
  readonly zoom: ZoomRecordings | null;
  readonly artifacts: ArtifactsStarter | null;
  readonly now: () => Date;
  readonly newId: () => string;
};

const RECORDING_EVENTS = ['recording.completed', 'recording.transcript_completed'];
const zoomUuid = z.string().min(1).max(200);
const payloadSchema = z.object({ payload: z.object({ object: z.object({ uuid: zoomUuid }) }) });

function uuidOf(envelope: IngestEnvelope): string | null {
  const parsed = payloadSchema.safeParse(envelope.payload);
  if (parsed.success) return parsed.data.payload.object.uuid;
  const prefix = `zoom:${envelope.event}:`;
  if (!envelope.payloadTruncated || !envelope.deliveryId.startsWith(prefix)) return null;
  const fromId = zoomUuid.safeParse(envelope.deliveryId.slice(prefix.length));
  return fromId.success ? fromId.data : null;
}

export function zoomIngestHandler(deps: ZoomIngestDeps): IngestHandler {
  return async (envelope, logger) => {
    const fields = { delivery_id: envelope.deliveryId, event: envelope.event };
    if (!RECORDING_EVENTS.includes(envelope.event)) return 'malformed';
    const uuid = uuidOf(envelope);
    if (uuid === null) return 'malformed';
    if (deps.zoom === null) {
      logger.info('zoom delivery received', { outcome: 'not_wired', ...fields });
      return 'handled';
    }
    const listed = await deps.zoom.recordingsOf(uuid);
    if (!listed.ok && listed.reason === 'unreachable') throw new Error('zoom unreachable');
    if (!listed.ok) {
      logger.warn('zoom recordings not read', { outcome: listed.reason, ...fields });
      return 'handled';
    }
    const set = listed.value;
    const added = await upsertPendingRecordings(deps.db, set, {
      newId: deps.newId,
      at: deps.now(),
    });
    const keys = { uuid, meetingId: set.meetingId, startedAt: set.startedAt };
    const meeting = await meetingByZoom(deps.db, keys);
    if (deps.artifacts === null) {
      logger.info('meeting artifacts not started', { outcome: 'not_wired', ...fields, added });
      return 'handled';
    }
    const params = {
      zoomMeetingUuid: uuid,
      meetingPageId: meeting?.pageId ?? null,
      traceId: envelope.traceId,
    };
    await deps.artifacts.create({ id: deps.newId(), params });
    logger.info('meeting artifacts started', { outcome: 'artifacts_started', ...fields, added });
    return 'handled';
  };
}
