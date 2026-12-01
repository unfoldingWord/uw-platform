import type { FilesBucket } from '../env.ts';

async function bytesOf(value: Uint8Array | ReadableStream<Uint8Array>): Promise<Uint8Array> {
  if (value instanceof Uint8Array) return Uint8Array.from(value);
  const chunks: number[] = [];
  for await (const chunk of value) chunks.push(...chunk);
  return Uint8Array.from(chunks);
}

type Held = { readonly bytes: Uint8Array; readonly contentType: string | undefined };

export function memoryBucket(): FilesBucket {
  const held = new Map<string, Held>();
  return {
    put: async (key, value, options) => {
      held.set(key, {
        bytes: await bytesOf(value),
        contentType: options?.httpMetadata?.contentType,
      });
    },
    get: async (key) => {
      const found = held.get(key);
      if (found === undefined) return null;
      const buffer = new ArrayBuffer(found.bytes.byteLength);
      new Uint8Array(buffer).set(found.bytes);
      return {
        arrayBuffer: async () => buffer,
        httpMetadata: found.contentType === undefined ? {} : { contentType: found.contentType },
      };
    },
    delete: async (key) => {
      held.delete(key);
    },
  };
}
