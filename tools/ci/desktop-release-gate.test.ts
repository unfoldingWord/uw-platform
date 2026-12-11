import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

type Workflow = { jobs?: Record<string, { steps?: { run?: string }[] }> };

const workflow = parse(readFileSync('.github/workflows/desktop-release.yml', 'utf8')) as Workflow;
const gate = (workflow.jobs?.['release-gate']?.steps ?? [])
  .flatMap((step) => (step.run === undefined ? [] : [step.run]))
  .join('\n');

const stub = `#!/usr/bin/env bash
echo "$*" >> "$GIT_LOG"
if [[ "$1" == "merge-base" ]]; then
  [[ "$ON_MAIN" == "yes" ]]
fi
`;

function runGate(ref: string, onMain: boolean): { log: string; failed: boolean } {
  const dir = mkdtempSync(join(tmpdir(), 'uw-gate-'));
  try {
    mkdirSync(join(dir, 'bin'));
    writeFileSync(join(dir, 'bin', 'git'), stub);
    chmodSync(join(dir, 'bin', 'git'), 0o755);
    const log = join(dir, 'log');
    writeFileSync(log, '');
    const env = {
      PATH: `${join(dir, 'bin')}:${process.env['PATH'] ?? ''}`,
      GIT_LOG: log,
      ON_MAIN: onMain ? 'yes' : 'no',
      REF: ref,
      SHA: 'abc123',
    };
    let failed = false;
    try {
      execFileSync('bash', ['-c', gate], { env, stdio: 'pipe' });
    } catch {
      failed = true;
    }
    return { log: readFileSync(log, 'utf8'), failed };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('the desktop release gate', () => {
  it('passes a v* tag whose commit is on main, after fetching main', () => {
    const { log, failed } = runGate('refs/tags/v1.2.3', true);
    expect(failed).toBe(false);
    expect(log).toBe('fetch --no-tags origin main\nmerge-base --is-ancestor abc123 origin/main\n');
  });

  it('refuses a v* tag whose commit is not on main', () => {
    const { log, failed } = runGate('refs/tags/v1.2.3', false);
    expect(failed).toBe(true);
    expect(log).toContain('merge-base --is-ancestor abc123 origin/main');
  });

  it.each(['refs/heads/main', 'refs/heads/develop', 'refs/tags/release-1', 'refs/pull/7/merge'])(
    'refuses %s before asking git anything',
    (ref) => {
      const { log, failed } = runGate(ref, true);
      expect(failed).toBe(true);
      expect(log).toBe('');
    },
  );
});
