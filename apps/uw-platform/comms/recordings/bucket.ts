import type { FilesBucket } from '../../env.ts';
import { refusal, success } from '../outbound/bounded.ts';
import {
  acceptable,
  bucketReader,
  hex,
  type RecordingStore,
  type StoredRecording,
} from './store.ts';

type Hashing = {
  readonly transform: TransformStream<Uint8Array, Uint8Array>;
  readonly digest: Promise<ArrayBuffer>;
  readonly seen: () => number;
};

function hashing(length: number): Hashing {
  const digest = new crypto.DigestStream('SHA-256');
  const writer = digest.getWriter();
  let seen = 0;
  const transform = new TransformStream<Uint8Array, Uint8Array>({
    transform: async (chunk, controller) => {
      seen += chunk.byteLength;
      if (seen > length) throw new RangeError('longer than promised');
      await writer.write(chunk);
      controller.enqueue(chunk);
    },
    flush: async () => {
      await writer.close();
    },
  });
  const settled = digest.digest;
  settled.catch(() => undefined);
  return { transform, digest: settled, seen: () => seen };
}

async function streamedPut(
  bucket: FilesBucket,
  key: string,
  stream: ReadableStream<Uint8Array>,
  length: number,
  contentType: string,
): Promise<StoredRecording> {
  const hashed = hashing(length);
  const fixed = new FixedLengthStream(length);
  const piping = stream.pipeThrough(hashed.transform).pipeTo(fixed.writable);
  await Promise.all([bucket.put(key, fixed.readable, { httpMetadata: { contentType } }), piping]);
  if (hashed.seen() !== length) throw new RangeError('length mismatch');
  return { sha256: hex(await hashed.digest), bytes: length };
}

export function bucketRecordings(bucket: FilesBucket): RecordingStore {
  return {
    putStream: async (key, stream, length, contentType) => {
      if (!acceptable(length)) return refusal('too_large');
      try {
        return success(await streamedPut(bucket, key, stream, length, contentType));
      } catch {
        await bucket.delete(key).catch(() => undefined);
        return refusal('failed');
      }
    },
    remove: async (key) => {
      await bucket.delete(key);
    },
    ...bucketReader(bucket),
  };
}
