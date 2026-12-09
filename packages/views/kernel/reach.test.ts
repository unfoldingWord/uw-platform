import { describe, expect, it } from 'vitest';
import { reachSchema, reaches } from './reach.ts';

describe('every control carries a Reach from a closed set', () => {
  it('names exactly live, queued, needs a connection and hidden', () => {
    expect(reaches).toEqual(['live', 'queued', 'needs_connection', 'hidden']);
  });

  it.each(reaches)('parses %s', (reach) => {
    expect(reachSchema.parse(reach)).toBe(reach);
  });

  it.each(['offline', 'disabled', '', null])('refuses %s', (reach) => {
    expect(reachSchema.safeParse(reach).success).toBe(false);
  });
});
