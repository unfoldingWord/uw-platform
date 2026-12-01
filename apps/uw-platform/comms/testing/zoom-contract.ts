import { describe, expect, it } from 'vitest';
import type { ZoomRecordings } from '../zoom/client.ts';

type ZoomWorldFile = {
  readonly fileId: string;
  readonly fileType: string;
  readonly recordingType: string;
  readonly bytes: Uint8Array;
};

export type ZoomWorldMeeting = {
  readonly uuid: string;
  readonly meetingId: number;
  readonly hostEmail: string | null;
  readonly topic: string | null;
  readonly startTime: string;
  readonly files: readonly ZoomWorldFile[];
};

export type ZoomWorld = { readonly meetings: readonly ZoomWorldMeeting[] };

export type ZoomFailure = 'unreachable' | 'garbage' | 'stall';

export type ZoomSubject = {
  readonly zoom: ZoomRecordings;
  failNext(failure: ZoomFailure): void;
};

const encoder = new TextEncoder();

const zoomTranscript = [
  'WEBVTT',
  '',
  '1',
  '00:00:01.000 --> 00:00:04.000',
  'Ana Lima: Welcome, everyone.',
  '',
].join('\n');

export const zoomWorld: ZoomWorld = {
  meetings: [
    {
      uuid: 'aDYlohsHRtCd4ii1uC2+hA==',
      meetingId: 81234567890,
      hostEmail: 'ana@unfoldingword.org',
      topic: 'Translation sync',
      startTime: '2026-11-20T15:00:00Z',
      files: [
        {
          fileId: 'file-video-1',
          fileType: 'MP4',
          recordingType: 'shared_screen_with_speaker_view',
          bytes: encoder.encode('video bytes for the fixture'),
        },
        {
          fileId: 'file-audio-1',
          fileType: 'M4A',
          recordingType: 'audio_only',
          bytes: encoder.encode('audio bytes'),
        },
        {
          fileId: 'file-transcript-1',
          fileType: 'TRANSCRIPT',
          recordingType: 'audio_transcript',
          bytes: encoder.encode(zoomTranscript),
        },
      ],
    },
    {
      uuid: '/ajXp112QmuoKj4854875==',
      meetingId: 81234567891,
      hostEmail: null,
      topic: null,
      startTime: '2026-11-21T09:30:00Z',
      files: [
        {
          fileId: 'file-audio-2',
          fileType: 'M4A',
          recordingType: 'audio_only',
          bytes: encoder.encode('second audio'),
        },
      ],
    },
  ],
};

const [first, second] = zoomWorld.meetings;
const firstUuid = first?.uuid ?? '';
const secondUuid = second?.uuid ?? '';

async function bytesOf(stream: ReadableStream<Uint8Array>): Promise<string> {
  return new Response(stream).text();
}

function listing(open: () => Promise<ZoomSubject>): void {
  it('lists the recording files of a meeting with their kinds, sizes and times', async () => {
    const outcome = await (await open()).zoom.recordingsOf(firstUuid);
    if (!outcome.ok) throw new Error(`refused: ${outcome.reason}`);
    expect(outcome.value.uuid).toBe(firstUuid);
    expect(outcome.value.meetingId).toBe('81234567890');
    expect(outcome.value.hostEmail).toBe('ana@unfoldingword.org');
    expect(outcome.value.startedAt?.toISOString()).toBe('2026-11-20T15:00:00.000Z');
    expect(outcome.value.files.map((file) => [file.fileId, file.kind, file.bytes])).toEqual([
      ['file-video-1', 'video', 27],
      ['file-audio-1', 'audio', 11],
      ['file-transcript-1', 'transcript', zoomTranscript.length],
    ]);
    expect(outcome.value.files.map((file) => file.contentType)).toEqual([
      'video/mp4',
      'audio/mp4',
      'text/vtt',
    ]);
  });

  it('reaches a meeting whose uuid starts with a slash', async () => {
    const outcome = await (await open()).zoom.recordingsOf(secondUuid);
    expect(outcome.ok && outcome.value.files.map((file) => file.fileId)).toEqual(['file-audio-2']);
  });

  it('answers not_found for a meeting Zoom does not know', async () => {
    const outcome = await (await open()).zoom.recordingsOf('unknown-uuid==');
    expect(outcome).toEqual({ ok: false, reason: 'not_found' });
  });
}

function opening(open: () => Promise<ZoomSubject>): void {
  it('zoom open streams a file with its length', async () => {
    const outcome = await (await open()).zoom.open(firstUuid, 'file-audio-1');
    if (!outcome.ok) throw new Error(`refused: ${outcome.reason}`);
    expect(outcome.value.length).toBe(11);
    expect(outcome.value.contentType).toBe('audio/mp4');
    expect(outcome.value.stream).toBeInstanceOf(ReadableStream);
    expect(await bytesOf(outcome.value.stream)).toBe('audio bytes');
  });

  it('answers not_found for a file the meeting does not hold', async () => {
    const outcome = await (await open()).zoom.open(firstUuid, 'file-audio-2');
    expect(outcome).toEqual({ ok: false, reason: 'not_found' });
  });

  it('reads the transcript VTT as text, and null when the meeting has none', async () => {
    const { zoom } = await open();
    expect(await zoom.transcriptVtt(firstUuid)).toEqual({ ok: true, value: zoomTranscript });
    expect(await zoom.transcriptVtt(secondUuid)).toEqual({ ok: true, value: null });
  });
}

function failing(open: () => Promise<ZoomSubject>): void {
  it.each([
    ['unreachable', 'unreachable'],
    ['stall', 'unreachable'],
    ['garbage', 'refused'],
  ] as const)(
    'every client returns a closed refusal, never throws, on %s',
    async (failure, reason) => {
      const subject = await open();
      subject.failNext(failure);
      expect(await subject.zoom.recordingsOf(firstUuid)).toEqual({ ok: false, reason });
      subject.failNext(failure);
      expect(await subject.zoom.transcriptVtt(firstUuid)).toEqual({ ok: false, reason });
      subject.failNext(failure);
      expect(await subject.zoom.open(firstUuid, 'file-audio-1')).toEqual({ ok: false, reason });
    },
  );
}

export function describeZoomContract(adapter: string, open: () => Promise<ZoomSubject>): void {
  describe(`CM-9 zoom recordings contract on ${adapter}`, () => {
    listing(open);
    opening(open);
    failing(open);
  });
}
