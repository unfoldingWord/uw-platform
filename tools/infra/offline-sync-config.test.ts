import { readFileSync } from 'node:fs';
import { parse } from 'smol-toml';
import { describe, expect, it } from 'vitest';

type Block = Record<string, unknown>;

const files = ['wrangler.toml', 'wrangler.go-live.toml'] as const;
const expected = new Map([
  ['staging', 'on'],
  ['production', 'off'],
]);

function varsOf(file: string, env: string): Map<string, unknown> {
  const config = parse(readFileSync(`infra/uw-platform/${file}`, 'utf8')) as Block;
  const environments = new Map(Object.entries((config['env'] ?? {}) as Record<string, Block>));
  return new Map(Object.entries((environments.get(env)?.['vars'] ?? {}) as Block));
}

describe('offline sync is behind a flag that is off in production', () => {
  it.each(files)('%s turns offline sync on in staging and off in production', (file) => {
    for (const [env, value] of expected) {
      expect(varsOf(file, env).get('OFFLINE_SYNC'), `${file} ${env}`).toBe(value);
    }
  });

  it('declares the flag as a Worker binding', () => {
    expect(readFileSync('apps/uw-platform/env.ts', 'utf8')).toContain('  OFFLINE_SYNC?: string;');
  });
});
