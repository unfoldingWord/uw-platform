import { describe, expect, it } from 'vitest';
import { boundedBodyText, type BodySource, type BodyTextDecoder } from './body.ts';

function bytesOf(text: string): Uint8Array {
  return Uint8Array.from(text, (character) => character.charCodeAt(0));
}

function recordingDecoder() {
  const calls: { readonly bytes: number; readonly stream: boolean }[] = [];
  const decoder: BodyTextDecoder = {
    decode(bytes, options) {
      calls.push({ bytes: bytes?.byteLength ?? 0, stream: options?.stream === true });
      return bytes === undefined ? '' : String.fromCharCode(...bytes);
    },
  };
  return { decoder, calls };
}

function chunked(chunks: readonly Uint8Array[], declared?: number) {
  const seen = { readers: 0, reads: 0, cancels: 0 };
  let next = 0;
  const source: BodySource = {
    headers: {
      get: (name) =>
        name === 'content-length' && declared !== undefined ? String(declared) : null,
    },
    body: {
      getReader() {
        seen.readers += 1;
        return {
          read: async () => {
            seen.reads += 1;
            const value = chunks[next];
            next += 1;
            return value === undefined ? { done: true } : { done: false, value };
          },
          cancel: async () => {
            seen.cancels += 1;
          },
        };
      },
    },
  };
  return { source, seen };
}

function repeated(count: number, size: number): readonly Uint8Array[] {
  return Array.from({ length: count }, () => new Uint8Array(size).fill(0x20));
}

describe('the bounded body reader', () => {
  it('returns every chunk in order and flushes the decoder once at the end', async () => {
    const { source } = chunked([bytesOf('{"a"'), bytesOf(':1}')]);
    const { decoder, calls } = recordingDecoder();
    expect(await boundedBodyText(source, 16, decoder)).toBe('{"a":1}');
    expect(calls).toEqual([
      { bytes: 4, stream: true },
      { bytes: 3, stream: true },
      { bytes: 0, stream: false },
    ]);
  });

  it('answers an absent body as empty text', async () => {
    const source: BodySource = { headers: { get: () => null }, body: null };
    expect(await boundedBodyText(source, 16, recordingDecoder().decoder)).toBe('');
  });

  it('refuses a body declared over the cap without opening it', async () => {
    const { source, seen } = chunked(repeated(4, 8), 17);
    expect(await boundedBodyText(source, 16, recordingDecoder().decoder)).toBeNull();
    expect(seen.readers).toBe(0);
  });

  it('stops reading and cancels as soon as an undeclared body passes the cap', async () => {
    const { source, seen } = chunked(repeated(100, 8));
    const { decoder, calls } = recordingDecoder();
    expect(await boundedBodyText(source, 16, decoder)).toBeNull();
    expect(seen.reads).toBe(3);
    expect(seen.cancels).toBe(1);
    expect(calls.reduce((total, call) => total + call.bytes, 0)).toBe(16);
  });

  it('stops reading and cancels when a body passes the cap its length understated', async () => {
    const { source, seen } = chunked(repeated(100, 8), 2);
    expect(await boundedBodyText(source, 16, recordingDecoder().decoder)).toBeNull();
    expect(seen.reads).toBe(3);
    expect(seen.cancels).toBe(1);
  });

  it('reads a body of exactly the cap', async () => {
    const { source, seen } = chunked(repeated(2, 8));
    expect(await boundedBodyText(source, 16, recordingDecoder().decoder)).toBe(' '.repeat(16));
    expect(seen.cancels).toBe(0);
  });
});
