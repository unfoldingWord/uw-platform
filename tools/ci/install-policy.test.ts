import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

type Workspace = {
  minimumReleaseAge?: number;
  minimumReleaseAgeExclude?: string[];
  trustPolicy?: string;
  trustPolicyExclude?: string[];
  blockExoticSubdeps?: boolean;
};

const workspace = parse(readFileSync('pnpm-workspace.yaml', 'utf8')) as Workspace;
const manifest = JSON.parse(readFileSync('package.json', 'utf8')) as { packageManager?: string };

const minutesInSevenDays = 7 * 24 * 60;
const firstPnpmWithEverySetting = [10, 26, 0];

function pinnedPnpm(): number[] {
  const version = /^pnpm@(\d+)\.(\d+)\.(\d+)/.exec(manifest.packageManager ?? '');
  return version === null ? [] : version.slice(1).map(Number);
}

function atLeast(version: number[], floor: number[]): boolean {
  const differing = floor.findIndex((part, index) => (version[index] ?? -1) !== part);
  return differing === -1 || (version[differing] ?? -1) > (floor[differing] ?? 0);
}

describe('an install refuses what a registry attacker would publish', () => {
  it('waits seven days before a newly published version can be resolved', () => {
    expect(workspace.minimumReleaseAge).toBeGreaterThanOrEqual(minutesInSevenDays);
  });

  it('exempts no package from the wait', () => {
    expect(workspace.minimumReleaseAgeExclude ?? []).toEqual([]);
  });

  it('refuses a version whose publishing evidence is weaker than an earlier release', () => {
    expect(workspace.trustPolicy).toBe('no-downgrade');
    expect(workspace.trustPolicyExclude ?? []).toEqual([]);
  });

  it('refuses a transitive dependency fetched from a git repository or a tarball address', () => {
    expect(workspace.blockExoticSubdeps).toBe(true);
  });

  it('pins a pnpm that understands every one of those settings', () => {
    expect(pinnedPnpm()).toHaveLength(3);
    expect(atLeast(pinnedPnpm(), firstPnpmWithEverySetting)).toBe(true);
  });
});
