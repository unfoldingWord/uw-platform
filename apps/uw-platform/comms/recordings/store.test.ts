import { MAX_RECORDING_BYTES } from '@uw/contracts';
import { describe, expect, it } from 'vitest';
import { recordingBucket } from '../testing/recording-bucket.ts';
import { bucketRecordings } from './bucket.ts';
import { memoryRecordings, recordingKey, type RecordingStore } from './store.ts';

const encoder = new TextEncoder();
const key = recordingKey(
  '00000000-0000-4000-8000-0000000254b1',
  '00000000-0000-4000-8000-0000000254c1',
  '00000000-0000-4000-8000-0000000254d1',
);
const otherAttempt = recordingKey(
  '00000000-0000-4000-8000-0000000254b1',
  '00000000-0000-4000-8000-0000000254c1',
  '00000000-0000-4000-8000-0000000254d2',
);

function chunked(parts: readonly string[]): ReadableStream<Uint8Array> {
  let next = 0;
  return new ReadableStream<Uint8Array>({
    pull: (controller) => {
      const part = parts[next++];
      if (part === undefined) controller.close();
      else controller.enqueue(encoder.encode(part));
    },
  });
}

async function sha256Of(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function storing(open: () => RecordingStore): void {
  it('stores a stream under its key and returns the sha256 and byte count', async () => {
    const store = open();
    const stored = await store.putStream(key, chunked(['abc', 'def', 'gh']), 8, 'audio/mp4');
    expect(stored).toEqual({ ok: true, value: { sha256: await sha256Of('abcdefgh'), bytes: 8 } });
    const opened = await store.open(key, null);
    expect(opened?.size).toBe(8);
    expect(opened?.contentType).toBe('audio/mp4');
    expect(opened && (await new Response(opened.body).text())).toBe('abcdefgh');
  });

  it('opens a byte range of a stored recording', async () => {
    const store = open();
    await store.putStream(key, chunked(['abcdefgh']), 8, 'video/mp4');
    const opened = await store.open(key, { offset: 2, length: 3 });
    expect(opened?.size).toBe(8);
    expect(opened && (await new Response(opened.body).text())).toBe('cde');
    expect(await store.open('recordings/missing', null)).toBeNull();
  });

  it('removes one attempt key and leaves another attempt of the same recording', async () => {
    const store = open();
    await store.putStream(key, chunked(['abcdefgh']), 8, 'audio/mp4');
    await store.putStream(otherAttempt, chunked(['ijklmnop']), 8, 'audio/mp4');
    await store.remove(key);
    expect(await store.open(key, null)).toBeNull();
    const kept = await store.open(otherAttempt, null);
    expect(kept && (await new Response(kept.body).text())).toBe('ijklmnop');
  });
}

function failingOwnKey(open: () => RecordingStore): void {
  it('a failed put clears only its own attempt key, never another attempt', async () => {
    const store = open();
    await store.putStream(otherAttempt, chunked(['ijklmnop']), 8, 'audio/mp4');
    expect(await store.putStream(key, chunked(['abc']), 8, 'audio/mp4')).toEqual({
      ok: false,
      reason: 'failed',
    });
    expect(await store.open(key, null)).toBeNull();
    expect(await store.open(otherAttempt, null)).not.toBeNull();
  });
}

function refusing(open: () => RecordingStore): void {
  it('refuses a recording over the cap as too_large without reading it', async () => {
    const store = open();
    let pulled = false;
    const stream = new ReadableStream<Uint8Array>(
      {
        pull: () => {
          pulled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const stored = await store.putStream(key, stream, MAX_RECORDING_BYTES + 1, 'video/mp4');
    expect(stored).toEqual({ ok: false, reason: 'too_large' });
    expect(pulled).toBe(false);
    expect(await store.open(key, null)).toBeNull();
  });

  it('answers failed, keeping nothing, when the stream is shorter or longer than promised', async () => {
    const store = open();
    expect(await store.putStream(key, chunked(['abc']), 8, 'audio/mp4')).toEqual({
      ok: false,
      reason: 'failed',
    });
    expect(await store.putStream(key, chunked(['abcdefghij']), 8, 'audio/mp4')).toEqual({
      ok: false,
      reason: 'failed',
    });
    expect(await store.open(key, null)).toBeNull();
  });

  it('answers failed, never throwing, when the source stream errors', async () => {
    const store = open();
    const broken = new ReadableStream<Uint8Array>({
      pull: (controller) => controller.error(new Error('zoom hung up')),
    });
    expect(await store.putStream(key, broken, 8, 'audio/mp4')).toEqual({
      ok: false,
      reason: 'failed',
    });
  });
}

function describeRecordingStore(adapter: string, open: () => RecordingStore): void {
  describe(`CM-9 recording store contract on ${adapter}`, () => {
    storing(open);
    refusing(open);
    failingOwnKey(open);
  });
}

describeRecordingStore('the R2 bucket', () => bucketRecordings(recordingBucket()));
describeRecordingStore('the memory adapter', () => memoryRecordings());

describe('the R2 recording store', () => {
  it('recording store streams without buffering and returns sha256', async () => {
    const bucket = recordingBucket();
    const store = bucketRecordings(bucket);
    const stored = await store.putStream(key, chunked(['one ', 'two ', 'three']), 13, 'audio/mp4');
    expect(stored.ok && stored.value.sha256).toBe(await sha256Of('one two three'));
    expect(bucket.putValues).toEqual(['stream']);
  });

  it('keys a recording attempt under recordings/<meeting page>/<recording>/<attempt>', () => {
    expect(key).toBe(
      'recordings/00000000-0000-4000-8000-0000000254b1/00000000-0000-4000-8000-0000000254c1/00000000-0000-4000-8000-0000000254d1',
    );
  });
});
