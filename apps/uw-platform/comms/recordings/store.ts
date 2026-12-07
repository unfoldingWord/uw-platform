import { MAX_RECORDING_BYTES } from '@uw/contracts';
import type { FilesBucket } from '../../env.ts';
import { refusal, success, type Outcome } from '../outbound/bounded.ts';

type RecordingRefusal = 'too_large' | 'failed';
export type StoredRecording = { readonly sha256: string; readonly bytes: number };
type RecordingRange = { readonly offset: number; readonly length?: number };

type OpenedRecording = {
  readonly body: ReadableStream<Uint8Array>;
  readonly size: number;
  readonly contentType: string;
};

export type RecordingStore = {
  putStream(
    key: string,
    stream: ReadableStream<Uint8Array>,
    length: number,
    contentType: string,
  ): Promise<Outcome<StoredRecording, RecordingRefusal>>;
  open(key: string, range: RecordingRange | null): Promise<OpenedRecording | null>;
  remove(key: string): Promise<void>;
};

const UNKNOWN_TYPE = 'application/octet-stream';

export function recordingKey(meetingPageId: string, recordingId: string, attempt: string): string {
  return `recordings/${meetingPageId}/${recordingId}/${attempt}`;
}

export function hex(digest: ArrayBuffer): string {
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function acceptable(length: number): boolean {
  return Number.isSafeInteger(length) && length >= 0 && length <= MAX_RECORDING_BYTES;
}

export function bucketReader(bucket: FilesBucket): Pick<RecordingStore, 'open'> {
  return {
    open: async (key, range) => {
      const found = await bucket.get(key, range === null ? undefined : { range });
      if (found === null || found.body === undefined || found.size === undefined) return null;
      return {
        body: found.body,
        size: found.size,
        contentType: found.httpMetadata?.contentType ?? UNKNOWN_TYPE,
      };
    },
  };
}

type Held = { readonly bytes: Uint8Array; readonly contentType: string };

async function drained(stream: ReadableStream<Uint8Array>): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}

export function memoryRecordings(): RecordingStore {
  const held = new Map<string, Held>();
  return {
    putStream: async (key, stream, length, contentType) => {
      if (!acceptable(length)) return refusal('too_large');
      const bytes = await drained(stream);
      if (bytes === null || bytes.byteLength !== length) return refusal('failed');
      held.set(key, { bytes, contentType });
      const digest = await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes));
      return success({ sha256: hex(digest), bytes: length });
    },
    open: async (key, range) => {
      const found = held.get(key);
      if (found === undefined) return null;
      const offset = range?.offset ?? 0;
      const end = range?.length === undefined ? undefined : offset + range.length;
      return {
        body: new Blob([Uint8Array.from(found.bytes.slice(offset, end))]).stream(),
        size: found.bytes.byteLength,
        contentType: found.contentType,
      };
    },
    remove: async (key) => {
      held.delete(key);
    },
  };
}
