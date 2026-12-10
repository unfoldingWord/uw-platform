import { z } from 'zod';
import { jdAreaSchema } from './areas.ts';

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const MAX_CURSOR_TEXT = 4000;

const decimal = z.string().regex(/^(0|[1-9][0-9]{0,19})$/, 'a decimal without a sign');

const bootSchema = z.strictObject({
  areas: z.array(jdAreaSchema).max(50),
  readable: z.boolean(),
  source: z.number().int().min(0),
  after: z
    .string()
    .regex(/^[\x21-\x7e]{1,400}$/, 'a boot position is printable ASCII')
    .nullable(),
});

export const syncCursorSchema = z.strictObject({
  tx: decimal,
  seq: decimal,
  boot: bootSchema.nullable(),
});

export type SyncCursor = z.infer<typeof syncCursorSchema>;
export type SyncBoot = z.infer<typeof bootSchema>;

function sextetsOf(bytes: readonly number[]): number[] {
  const sextets: number[] = [];
  for (let start = 0; start < bytes.length; start += 3) {
    const group = bytes.slice(start, start + 3);
    const word = ((group[0] ?? 0) << 16) | ((group[1] ?? 0) << 8) | (group[2] ?? 0);
    for (let k = 0; k <= group.length; k += 1) sextets.push((word >> (18 - 6 * k)) & 63);
  }
  return sextets;
}

function bytesOf(sextets: readonly number[]): number[] {
  const bytes: number[] = [];
  for (let start = 0; start < sextets.length; start += 4) {
    const group = sextets.slice(start, start + 4);
    const word =
      ((group[0] ?? 0) << 18) | ((group[1] ?? 0) << 12) | ((group[2] ?? 0) << 6) | (group[3] ?? 0);
    for (let k = 0; k < group.length - 1; k += 1) bytes.push((word >> (16 - 8 * k)) & 255);
  }
  return bytes;
}

function toBase64Url(ascii: string): string {
  const bytes = [...ascii].map((character) => character.charCodeAt(0));
  if (bytes.some((byte) => byte > 127)) throw new TypeError('a sync cursor is ASCII');
  return sextetsOf(bytes)
    .map((sextet) => alphabet.charAt(sextet))
    .join('');
}

function fromBase64Url(text: string): string | null {
  if (text.length === 0 || text.length % 4 === 1) return null;
  const sextets = [...text].map((character) => alphabet.indexOf(character));
  if (sextets.some((sextet) => sextet < 0)) return null;
  const bytes = bytesOf(sextets);
  if (bytes.some((byte) => byte > 127)) return null;
  const ascii = String.fromCharCode(...bytes);
  return toBase64Url(ascii) === text ? ascii : null;
}

function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function encodeSyncCursor(cursor: SyncCursor): string {
  return toBase64Url(JSON.stringify(cursor));
}

export function decodeSyncCursor(text: string): SyncCursor | null {
  if (text.length > MAX_CURSOR_TEXT) return null;
  const json = fromBase64Url(text);
  if (json === null) return null;
  const parsed = syncCursorSchema.safeParse(parsedJson(json));
  return parsed.success ? parsed.data : null;
}

export const syncCursorTextSchema = z
  .string()
  .max(MAX_CURSOR_TEXT)
  .refine((text) => decodeSyncCursor(text) !== null, 'a sync cursor this server issued');
