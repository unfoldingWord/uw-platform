import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

type Step = {
  name?: string;
  uses?: string;
  run?: string;
  if?: string;
  with?: Record<string, unknown>;
};
type Job = {
  'runs-on'?: string;
  needs?: string[];
  permissions?: unknown;
  steps?: Step[];
};
type Workflow = {
  name?: string;
  on?: Record<string, unknown>;
  concurrency?: { group?: string; 'cancel-in-progress'?: boolean };
  permissions?: unknown;
  jobs?: Record<string, Job>;
};

const file = '.github/workflows/desktop-release.yml';
const script = '.github/scripts/publish-desktop-release.sh';
const text = readFileSync(file, 'utf8');
const workflow = parse(text) as Workflow;
const jobs = workflow.jobs ?? {};
const builds: [string, string][] = [
  ['linux', 'ubuntu-24.04'],
  ['macos', 'macos-15'],
  ['windows', 'windows-2025'],
];

function job(id: string): Job {
  const found = jobs[id];
  if (found === undefined) throw new Error(`no job ${id}`);
  return found;
}

function runs(found: Job): string[] {
  return (found.steps ?? []).flatMap((step) => (step.run === undefined ? [] : [step.run.trim()]));
}

function uses(found: Job): string[] {
  return (found.steps ?? []).flatMap((step) => (step.uses === undefined ? [] : [step.uses]));
}

function jobsWith(action: string): string[] {
  return Object.entries(jobs)
    .filter(([, found]) => uses(found).some((name) => name.startsWith(action)))
    .map(([id]) => id);
}

function runsCommand(found: Job, command: string): boolean {
  return runs(found).some((run) => run.includes(command));
}

function jobsRunning(command: string): string[] {
  return Object.entries(jobs)
    .filter(([, found]) => runsCommand(found, command))
    .map(([id]) => id);
}

const stub = `#!/usr/bin/env bash
echo "$*" >> "$GH_LOG"
if [[ "$1 $2" == "release view" ]]; then
  case "$STUB_RELEASE" in
    draft) echo true ;;
    published) echo false ;;
    *) exit 1 ;;
  esac
fi
`;

function publish(release: string, installers: string[]): { log: string; failed: boolean } {
  const dir = mkdtempSync(join(tmpdir(), 'uw-release-'));
  try {
    mkdirSync(join(dir, 'bin'));
    writeFileSync(join(dir, 'bin', 'gh'), stub);
    chmodSync(join(dir, 'bin', 'gh'), 0o755);
    for (const name of installers) {
      mkdirSync(join(dir, 'in', name, '..'), { recursive: true });
      writeFileSync(join(dir, 'in', name), '');
    }
    const log = join(dir, 'log');
    writeFileSync(log, '');
    const env = {
      PATH: `${join(dir, 'bin')}:${process.env['PATH'] ?? ''}`,
      GH_LOG: log,
      STUB_RELEASE: release,
    };
    let failed = false;
    try {
      execFileSync('bash', [script, 'v1.2.3', join(dir, 'in')], { env, stdio: 'pipe' });
    } catch {
      failed = true;
    }
    return { log: readFileSync(log, 'utf8').replaceAll(join(dir, 'in'), 'in'), failed };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const built = [
  'desktop-linux/deb/unfoldingWord_0.1.0_amd64.deb',
  'desktop-linux/rpm/unfoldingWord-0.1.0-1.x86_64.rpm',
  'desktop-linux/appimage/unfoldingWord_0.1.0_amd64.AppImage',
  'desktop-macos/dmg/unfoldingWord_0.1.0_aarch64.dmg',
  'desktop-windows/msi/unfoldingWord_0.1.0_x64_en-US.msi',
  'desktop-windows/nsis/unfoldingWord_0.1.0_x64-setup.exe',
];

describe('the desktop release workflow', () => {
  it('is named Desktop Release and runs only on a pushed v* tag or a dispatch', () => {
    expect(workflow.name).toBe('Desktop Release');
    expect(workflow.on).toEqual({ push: { tags: ['v*'] }, workflow_dispatch: null });
  });

  it('runs once per tag and never cancels a run in progress', () => {
    expect(workflow.concurrency?.group).toContain('${{ github.ref }}');
    expect(workflow.concurrency?.['cancel-in-progress']).toBe(false);
  });

  it('refuses anything but a v* tag whose commit is on main, before any build', () => {
    const gate = runs(job('release-gate')).join('\n');
    expect(gate).toContain('refs/tags/v*)');
    expect(gate).toContain('git merge-base --is-ancestor "$SHA" origin/main');
    expect(
      Object.values(jobs)
        .flatMap(runs)
        .filter((run) => run.includes('${{')),
    ).toEqual([]);
    for (const [id] of builds) expect(job(id).needs).toEqual(['release-gate']);
  });

  it.each(builds)('bundles on %s (%s) with the pinned toolchain, and uploads it', (id, runner) => {
    const build = job(id);
    expect(build['runs-on']).toBe(runner);
    expect(runs(build)).toContain('rustup toolchain install');
    expect(runs(build)).toContain('pnpm --filter @uw/uw-desktop run bundle');
    expect(uses(build).some((name) => name.startsWith('Swatinem/rust-cache@'))).toBe(true);
    expect(uses(build)).toContain('./.github/actions/setup');
    expect(uses(build).some((name) => name.startsWith('actions/upload-artifact@'))).toBe(true);
  });

  it('installs the Linux libraries only on Linux, and uploads only from the builds', () => {
    expect(jobsRunning('apt-get install')).toEqual(['linux']);
    expect(jobsWith('actions/upload-artifact@')).toEqual(['linux', 'macos', 'windows']);
  });

  it('publishes only after every build, and only that job may write', () => {
    expect(workflow.permissions).toEqual({ contents: 'read' });
    const writers = Object.entries(jobs).filter(([, found]) => found.permissions !== undefined);
    expect(writers.map(([id]) => id)).toEqual(['publish']);
    expect(job('publish').permissions).toEqual({ contents: 'write' });
    expect(job('publish').needs).toEqual(['linux', 'macos', 'windows']);
    expect(jobsWith('actions/download-artifact@')).toEqual(['publish']);
    expect(runs(job('publish')).join('\n')).toContain(`bash ${script}`);
    expect(text).not.toMatch(/\bsecrets\b/);
  });

  it('builds against the default staging origin, as the release notes say', () => {
    expect(text).not.toContain('UW_DESKTOP_ORIGIN');
  });
});

describe('the installers the release is published from', () => {
  it('downloads each platform by name, so a missing one fails the job', () => {
    const downloads = (job('publish').steps ?? []).filter((step) =>
      (step.uses ?? '').startsWith('actions/download-artifact@'),
    );
    expect(downloads.map((step) => step.with)).toEqual(
      ['desktop-linux', 'desktop-macos', 'desktop-windows'].map((name) => ({
        name,
        path: `installers/${name}`,
      })),
    );
  });
});

describe('publishing the desktop installers', () => {
  it('creates a draft release named after the tag with every installer and nothing else', () => {
    const { log, failed } = publish('none', [...built, 'desktop-macos/macos/unfoldingWord.app/x']);
    expect(failed).toBe(false);
    const create = log.slice(log.indexOf('release create'));
    expect(create).toMatch(/^release create v1\.2\.3 --draft --verify-tag --title v1\.2\.3 /);
    expect(create).toMatch(/not signed/);
    expect(create).toMatch(/does not update itself/);
    expect(create).not.toMatch(/over this one/);
    expect(create).toMatch(/version .* not .* tag/);
    expect(create).toMatch(/Apple silicon/);
    expect(create).toMatch(/staging platform/);
    for (const name of built) expect(create).toContain(`in/${name}`);
    expect(create).not.toContain('unfoldingWord.app');
  });

  it('replaces the installers on a draft that already exists', () => {
    const { log, failed } = publish('draft', built);
    expect(failed).toBe(false);
    expect(log).toMatch(/^release upload v1\.2\.3 .* --clobber$/m);
    expect(log).not.toContain('release create');
  });

  it('leaves a published release alone and fails', () => {
    const { log, failed } = publish('published', built);
    expect(failed).toBe(true);
    expect(log).not.toMatch(/release (create|upload)/);
  });

  it('fails without writing when one platform left no installer', () => {
    const { log, failed } = publish(
      'none',
      built.filter((name) => !name.startsWith('desktop-macos/')),
    );
    expect(failed).toBe(true);
    expect(log).not.toMatch(/release (create|upload)/);
  });

  it('fails without writing when only one platform left installers', () => {
    const { log, failed } = publish(
      'draft',
      built.filter((name) => name.startsWith('desktop-windows/')),
    );
    expect(failed).toBe(true);
    expect(log).not.toMatch(/release (create|upload)/);
  });

  it('fails when the builds left no installer', () => {
    const { log, failed } = publish('none', ['desktop-linux/notes.txt']);
    expect(failed).toBe(true);
    expect(log).not.toMatch(/release (create|upload)/);
  });
});
