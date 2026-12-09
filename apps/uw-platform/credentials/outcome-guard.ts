import { toBase64, utf8 } from './base64.ts';

const MAX_DEPTH = 12;
const MAX_NODES = 10_000;

type Walk = { readonly needles: readonly Uint8Array[]; readonly hex: Uint8Array; nodes: number };

function startsAt(hay: Uint8Array, needle: Uint8Array, offset: number): boolean {
  return needle.every((byte, index) => hay[offset + index] === byte);
}

function within(hay: Uint8Array, needle: Uint8Array): boolean {
  if (needle.length === 0) return true;
  for (let offset = 0; offset + needle.length <= hay.length; offset += 1) {
    if (startsAt(hay, needle, offset)) return true;
  }
  return false;
}

const PERCENT = 0x25;
const PLUS = 0x2b;
const SPACE = 0x20;

function hexDigit(code: number | undefined): number {
  if (code === undefined) return -1;
  if (code >= 0x30 && code <= 0x39) return code - 0x30;
  const letter = code | 0x20;
  return letter >= 0x61 && letter <= 0x66 ? letter - 0x57 : -1;
}

function escapedByte(hay: Uint8Array, offset: number): number {
  if (hay.at(offset) !== PERCENT) return -1;
  const high = hexDigit(hay.at(offset + 1));
  const low = hexDigit(hay.at(offset + 2));
  return high < 0 || low < 0 ? -1 : high * 16 + low;
}

function decoded(hay: Uint8Array, plusIsSpace: boolean): Uint8Array | null {
  const out: number[] = [];
  let changed = false;
  let offset = 0;
  while (offset < hay.length) {
    const escaped = escapedByte(hay, offset);
    const byte = hay.at(offset) ?? 0;
    const spaced = plusIsSpace && byte === PLUS;
    out.push(escaped >= 0 ? escaped : spaced ? SPACE : byte);
    changed ||= escaped >= 0 || spaced;
    offset += escaped >= 0 ? 3 : 1;
  }
  return changed ? Uint8Array.from(out) : null;
}

function lowerAscii(hay: Uint8Array): Uint8Array {
  return hay.map((byte) => (byte >= 0x41 && byte <= 0x5a ? byte | 0x20 : byte));
}

function carriedIn(walk: Walk, hay: Uint8Array | null): boolean {
  return hay !== null && walk.needles.some((needle) => within(hay, needle));
}

function bytesCarry(walk: Walk, hay: Uint8Array): boolean {
  if (carriedIn(walk, hay) || within(lowerAscii(hay), walk.hex)) return true;
  return carriedIn(walk, decoded(hay, false)) || carriedIn(walk, decoded(hay, true));
}

function textCarries(walk: Walk, text: string): boolean {
  return bytesCarry(walk, utf8(text));
}

function hexOf(value: Uint8Array): string {
  return Array.from(value, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function isPlain(node: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(node);
  return prototype === Object.prototype || prototype === null;
}

function carries(walk: Walk, node: unknown, depth: number): boolean {
  walk.nodes += 1;
  if (depth > MAX_DEPTH || walk.nodes > MAX_NODES) return true;
  if (typeof node === 'string') return textCarries(walk, node);
  if (node === null || typeof node !== 'object') return typeof node === 'function';
  if (node instanceof Uint8Array) return bytesCarry(walk, node);
  if (Array.isArray(node)) return node.some((entry) => carries(walk, entry, depth + 1));
  if (!isPlain(node)) return true;
  return Object.entries(node).some(
    ([key, entry]) => textCarries(walk, key) || carries(walk, entry, depth + 1),
  );
}

export function outcomeCarries(outcome: unknown, value: Uint8Array<ArrayBuffer>): boolean {
  const encoded = toBase64(value);
  const unpadded = encoded.replaceAll('=', '');
  const urlSafe = unpadded.replaceAll('+', '-').replaceAll('/', '_');
  const needles = [value, utf8(unpadded), utf8(urlSafe)];
  return carries({ needles, hex: utf8(hexOf(value)), nodes: 0 }, outcome, 0);
}
