import { z } from 'zod';

const zoomUuid = z.string().min(1).max(200);
const zoomMeetingId = z.union([z.number().int().min(0), z.string().min(1).max(40)]);

export const zoomRecordingFileSchema = z.object({
  id: z.string().min(1).max(200).optional(),
  meeting_id: zoomUuid.optional(),
  recording_start: z.string().max(40).optional(),
  recording_end: z.string().max(40).optional(),
  file_type: z.string().min(1).max(40),
  file_extension: z.string().max(20).optional(),
  file_size: z.number().int().min(0).optional(),
  download_url: z.string().max(2000).optional(),
  status: z.string().max(40).optional(),
  recording_type: z.string().max(80).optional(),
});

const recordingObject = z.object({
  uuid: zoomUuid,
  id: zoomMeetingId,
  host_id: z.string().max(200).optional(),
  host_email: z.string().max(254).optional(),
  topic: z.string().max(500).optional(),
  start_time: z.string().max(40).optional(),
  duration: z.number().int().min(0).optional(),
  recording_files: z.array(zoomRecordingFileSchema).max(100).default([]),
});

const recordingEvent = <const E extends string>(event: E) =>
  z.object({
    event: z.literal(event),
    event_ts: z.number().int().min(0),
    download_token: z.string().max(4000).optional(),
    payload: z.object({
      account_id: z.string().max(200).optional(),
      object: recordingObject,
    }),
  });

export const zoomUrlValidationSchema = z.object({
  event: z.literal('endpoint.url_validation'),
  event_ts: z.number().int().min(0),
  payload: z.object({ plainToken: z.string().min(1).max(200) }),
});

export const zoomWebhookSchema = z.discriminatedUnion('event', [
  zoomUrlValidationSchema,
  recordingEvent('recording.completed'),
  recordingEvent('recording.transcript_completed'),
]);

export const ZOOM_STALE_AFTER_SECONDS = 300;

export type ZoomRecordingFile = z.infer<typeof zoomRecordingFileSchema>;
export type ZoomUrlValidation = z.infer<typeof zoomUrlValidationSchema>;
export type ZoomWebhook = z.infer<typeof zoomWebhookSchema>;
