import { describe, expect, it } from 'vitest';
import { toBase64, utf8 } from './base64.ts';
import { outcomeCarries } from './outcome-guard.ts';

const value = 'uw-planted-credential-value-158-guard';
const bytes = utf8(value);
const encoded = toBase64(bytes);

function nested(depth: number, leaf: unknown): unknown {
  return depth === 0 ? leaf : { next: nested(depth - 1, leaf) };
}

describe('#158 the outcome of a credentialed call is searched for the value', () => {
  it.each([
    ['a succeeded outcome', { outcome: 'succeeded', detail: { status: '202', id: 'msg_1' } }],
    ['a refused outcome', { outcome: 'refused', reason: 'partner_refused' }],
    ['nothing', undefined],
    ['null', null],
    ['a number', 202],
    ['a flag', true],
    ['a list of texts', ['sent', 'queued']],
    ['part of the value', { echoed: value.slice(0, value.length - 1) }],
    ['a short nesting', nested(8, 'done')],
  ])('lets %s through', (_name, outcome) => {
    expect(outcomeCarries(outcome, bytes)).toBe(false);
  });

  it.each([
    ['the value itself', value],
    ['the value in a field', { detail: { echoed: value } }],
    ['the value inside a longer text', { reason: `refused: Bearer ${value}.` }],
    ['the value as a key', { [value]: true }],
    ['the value in a nested list', { seen: [[{ deep: [value] }]] }],
    ['the value in base64', { basic: encoded }],
    ['the value in unpadded base64', { basic: encoded.replaceAll('=', '') }],
    ['the value in URL-safe base64', encoded.replaceAll('+', '-').replaceAll('/', '_')],
    ['the bytes of the value', { raw: utf8(`x${value}x`) }],
  ])('finds %s', (_name, outcome) => {
    expect(outcomeCarries(outcome, bytes)).toBe(true);
  });

  it.each([
    ['a map', new Map([['echoed', value]])],
    ['a set', new Set([value])],
    ['an error', new Error(value)],
    ['a response', new Response(value)],
    ['a function', () => value],
    ['a nesting too deep to walk', nested(40, 'done')],
    ['a list too long to walk', Array.from({ length: 20_000 }, () => 'done')],
  ])('refuses %s, which it cannot search to the end', (_name, outcome) => {
    expect(outcomeCarries(outcome, bytes)).toBe(true);
  });

  it('refuses an outcome that holds itself', () => {
    const loop: Record<string, unknown> = {};
    loop['self'] = loop;
    expect(outcomeCarries(loop, bytes)).toBe(true);
  });
});

const marked = 'uw planted/credential+value=158&guard?é';
const markedBytes = utf8(marked);

function hexOf(raw: Uint8Array): string {
  return Array.from(raw, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function mixedCase(hex: string): string {
  let letters = 0;
  const mixed = Array.from(hex, (digit) =>
    /[a-f]/.test(digit) && letters++ % 2 === 0 ? digit.toUpperCase() : digit,
  );
  return mixed.join('');
}

function everyByteEscaped(raw: Uint8Array): string {
  return Array.from(raw, (byte) => `%${byte.toString(16).padStart(2, '0')}`).join('');
}

describe('an outcome is searched for the value in hex and percent-encoding too', () => {
  it.each([
    ['in lower-case hex', { digest: hexOf(markedBytes) }],
    ['in upper-case hex', { digest: hexOf(markedBytes).toUpperCase() }],
    ['in hex of mixed case', { digest: mixedCase(hexOf(markedBytes)) }],
    ['in hex of mixed case, as bytes', { raw: utf8(mixedCase(hexOf(markedBytes))) }],
    ['as a form field', { echoed: new URLSearchParams({ token: marked }).toString() }],
    ['as a form field, as bytes', utf8(new URLSearchParams({ token: marked }).toString())],
    ['in hex inside a longer text', `key=0x${hexOf(markedBytes)};`],
    ['in hex as a key', { [hexOf(markedBytes)]: true }],
    ['in hex as bytes', { raw: utf8(`x${hexOf(markedBytes)}x`) }],
    ['as a URI component', { url: `https://partner.example/?key=${encodeURIComponent(marked)}` }],
    ['as a URI component in lower-case escapes', encodeURIComponent(marked).toLowerCase()],
    ['with every byte escaped in lower case', { echoed: everyByteEscaped(markedBytes) }],
    ['with every byte escaped in upper case', everyByteEscaped(markedBytes).toUpperCase()],
    ['with every byte escaped, as bytes', { raw: utf8(everyByteEscaped(markedBytes)) }],
  ])('finds the value %s', (_name, outcome) => {
    expect(outcomeCarries(outcome, markedBytes)).toBe(true);
  });

  it.each([
    ['a succeeded outcome', { outcome: 'succeeded', detail: { status: '202', id: 'msg_1' } }],
    ['the hex of another value', { digest: hexOf(utf8('another value entirely')) }],
    ['part of the hex of the value', { digest: hexOf(markedBytes).slice(2) }],
    ['another value as a URI component', encodeURIComponent('another value/entirely?')],
    ['part of the escaped value', everyByteEscaped(markedBytes).slice(3)],
    ['a percent sign that escapes nothing', { note: '100% done, 50%zz, ends with %4' }],
    ['escapes that are not text', { raw: '%ff%fe%00' }],
    ['another value as a form field', new URLSearchParams({ token: 'another value+x' }).toString()],
    ['the value with its plus read as a space', marked.replace('+', ' ')],
  ])('lets %s through', (_name, outcome) => {
    expect(outcomeCarries(outcome, markedBytes)).toBe(false);
  });
});
