import { matchesGlob } from 'node:path';
import { describe, expect, it } from 'vitest';
import config from '../../vitest.config.ts';

type Project = { readonly test?: { readonly name?: string; readonly include?: string[] } };

function includesOf(name: string): string[] {
  const projects = (config.test?.projects ?? []) as Project[];
  return projects.find((project) => project.test?.name === name)?.test?.include ?? [];
}

const runs = (path: string): boolean =>
  includesOf('node').some((pattern) => matchesGlob(path, pattern));

describe('the views tests run', () => {
  it.each([
    'packages/views/page/draw.test.tsx',
    'packages/views/page/assemble.test.ts',
    'packages/views/testing/skeleton.test.ts',
  ])('runs %s in the node project', (path) => {
    expect(runs(path)).toBe(true);
  });
});
