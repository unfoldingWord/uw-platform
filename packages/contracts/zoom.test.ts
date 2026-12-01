import { describe, expect, it } from 'vitest';
import { zoomWebhookSchema } from './zoom.ts';

const file = {
  id: 'f-1',
  meeting_id: 'uuid-1==',
  file_type: 'M4A',
  file_extension: 'M4A',
  file_size: 1024,
  download_url: 'https://zoom.us/rec/download/abc',
  status: 'completed',
  recording_type: 'audio_only',
};
const completed = {
  event: 'recording.completed',
  event_ts: 1_790_000_000_000,
  download_token: 'secret-token',
  payload: {
    account_id: 'acct',
    object: {
      uuid: 'uuid-1==',
      id: 81234567890,
      host_email: 'host@example.org',
      topic: 'Weekly sync',
      start_time: '2026-11-20T15:00:00Z',
      duration: 30,
      recording_files: [{ ...file, play_url: 'https://zoom.us/rec/play/abc' }],
      share_url: 'https://zoom.us/rec/share/abc',
    },
  },
  extra: 'dropped',
};

describe('CM-7 a Zoom webhook payload', () => {
  it('CM-7 zoom payload parses and strips unknown keys', () => {
    const parsed = zoomWebhookSchema.parse(completed);
    expect(parsed).not.toHaveProperty('extra');
    if (parsed.event === 'endpoint.url_validation') throw new Error('wrong event');
    expect(parsed.payload.object).not.toHaveProperty('share_url');
    expect(parsed.payload.object.recording_files).toEqual([file]);
  });

  it('CM-7 parses a url validation challenge', () => {
    const challenge = {
      event: 'endpoint.url_validation',
      event_ts: 1_790_000_000_000,
      payload: { plainToken: 'qgg8vlvZRS6UYooatFL8Aw' },
    };
    expect(zoomWebhookSchema.parse(challenge)).toEqual(challenge);
  });

  it('CM-7 parses a transcript completed event with no files', () => {
    const transcript = {
      ...completed,
      event: 'recording.transcript_completed',
      payload: { object: { uuid: 'uuid-1==', id: '81234567890' } },
    };
    const parsed = zoomWebhookSchema.parse(transcript);
    if (parsed.event === 'endpoint.url_validation') throw new Error('wrong event');
    expect(parsed.payload.object.recording_files).toEqual([]);
  });

  it.each([
    { ...completed, event: 'meeting.started' },
    { ...completed, payload: { object: { id: 1 } } },
    { event: 'endpoint.url_validation', event_ts: 1, payload: { plainToken: '' } },
  ])('CM-7 refuses %j', (payload) => {
    expect(zoomWebhookSchema.safeParse(payload).success).toBe(false);
  });
});
