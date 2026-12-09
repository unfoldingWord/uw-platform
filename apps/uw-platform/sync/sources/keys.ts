import { z } from 'zod';

const uuid = z.uuid();

export function uuidKeys(keys: readonly string[]): string[] {
  return [...new Set(keys)].filter((key) => uuid.safeParse(key).success);
}

export function isoOf(at: Date | null): string | null {
  return at === null ? null : at.toISOString();
}

export function uuidAfter(after: string | null): string | null {
  return after !== null && uuid.safeParse(after).success ? after : null;
}
