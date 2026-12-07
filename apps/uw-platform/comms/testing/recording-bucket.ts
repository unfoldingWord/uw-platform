import type { FilesBucket } from '../../env.ts';

type Held = { readonly bytes: Uint8Array; readonly contentType: string | undefined };

export type RecordingBucket = FilesBucket & {
  readonly putValues: readonly ('bytes' | 'stream')[];
  keys(): readonly string[];
};

async function drained(value: Uint8Array | ReadableStream<Uint8Array>): Promise<Uint8Array> {
  if (value instanceof Uint8Array) return Uint8Array.from(value);
  return new Uint8Array(await new Response(value).arrayBuffer());
}

export function recordingBucket(): RecordingBucket {
  const held = new Map<string, Held>();
  const putValues: ('bytes' | 'stream')[] = [];
  return {
    putValues,
    keys: () => [...held.keys()],
    put: async (key, value, options) => {
      putValues.push(value instanceof Uint8Array ? 'bytes' : 'stream');
      const bytes = await drained(value);
      held.set(key, { bytes, contentType: options?.httpMetadata?.contentType });
    },
    get: async (key, options) => {
      const found = held.get(key);
      if (found === undefined) return null;
      const offset = options?.range?.offset ?? 0;
      const length = options?.range?.length ?? found.bytes.byteLength - offset;
      const slice = found.bytes.slice(offset, offset + length);
      return {
        arrayBuffer: async () => slice.buffer,
        httpMetadata: found.contentType === undefined ? {} : { contentType: found.contentType },
        body: new Blob([slice]).stream(),
        size: found.bytes.byteLength,
      };
    },
    delete: async (key) => {
      held.delete(key);
    },
  };
}
