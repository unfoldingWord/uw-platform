import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import root from '../../package.json' with { type: 'json' };
import desktop from '../../apps/uw-desktop/package.json' with { type: 'json' };

type Step = {
  name?: string;
  uses?: string;
  'timeout-minutes'?: number;
  run?: string;
  'working-directory'?: string;
  with?: Record<string, unknown>;
};
type Job = { 'runs-on'?: string; steps?: Step[]; services?: Record<string, unknown> };
type Workflow = {
  name?: string;
  on?: Record<string, { branches?: string[]; paths?: string[] }>;
  permissions?: unknown;
  jobs?: Record<string, Job>;
};

const file = '.github/workflows/desktop.yml';
const text = readFileSync(file, 'utf8');
const workflow = parse(text) as Workflow;
const jobs = Object.values(workflow.jobs ?? {});
const shell = 'apps/uw-desktop/src-tauri';
const watched = [
  'apps/uw-desktop/**',
  'packages/sync-client/**',
  'packages/contracts/**',
  'packages/offline-ui/**',
  'packages/core/**',
  'packages/ui/**',
  'apps/uw-platform/islands/browser/**',
  'apps/uw-platform/views/**',
  'apps/uw-platform/sync/**',
  'pnpm-lock.yaml',
  '.github/workflows/desktop.yml',
];

function jobOn(runner: string): Job {
  const found = jobs.find((job) => job['runs-on'] === runner);
  if (found === undefined) throw new Error(`no job on ${runner}`);
  return found;
}

function runs(job: Job): string[] {
  return (job.steps ?? []).flatMap((step) => (step.run === undefined ? [] : [step.run.trim()]));
}

function uses(job: Job): string[] {
  return (job.steps ?? []).flatMap((step) => (step.uses === undefined ? [] : [step.uses]));
}

function scriptOf(scripts: Record<string, string>, name: string): string {
  return scripts[name] ?? '';
}

describe('the desktop workflow', () => {
  it('is named Desktop and runs on pull requests and pushes to main and develop that touch the app or the live pages it shows', () => {
    expect(workflow.name).toBe('Desktop');
    for (const trigger of ['pull_request', 'push']) {
      expect(workflow.on?.[trigger]?.branches).toEqual(['main', 'develop']);
      expect(workflow.on?.[trigger]?.paths).toEqual(watched);
    }
  });

  it('only reads the repository and holds no secret, because its builds are unsigned', () => {
    expect(workflow.permissions).toEqual({ contents: 'read' });
    expect(text).not.toMatch(/\bsecrets\b/);
  });

  it('checks, tests, bundles and drives the app on Linux', () => {
    const linux = runs(jobOn('ubuntu-24.04'));
    expect(linux).toContain('pnpm desktop:check');
    expect(linux).toContain('pnpm --filter @uw/uw-desktop run bundle');
    expect(linux).toContain('xvfb-run --auto-servernum pnpm --filter @uw/uw-desktop run e2e');
    expect(jobOn('ubuntu-24.04').services).toHaveProperty('postgres');
  });

  it('bounds the walk through the live window, so a swap that never happens fails the job', () => {
    const walk = (jobOn('ubuntu-24.04').steps ?? []).find((step) => step.run?.includes('run e2e'));
    expect(walk?.['timeout-minutes']).toBeGreaterThan(0);
    expect(walk?.name).toMatch(/live platform/);
  });

  it('bundles on macOS and Windows and uploads every bundle', () => {
    for (const runner of ['ubuntu-24.04', 'macos-15', 'windows-2025']) {
      const job = jobOn(runner);
      expect(runs(job)).toContain('pnpm --filter @uw/uw-desktop run bundle');
      expect(uses(job).some((action) => action.startsWith('actions/upload-artifact@'))).toBe(true);
      expect(uses(job).some((action) => action.startsWith('Swatinem/rust-cache@'))).toBe(true);
    }
  });

  it('installs the Rust toolchain the app pins, never an unpinnable toolchain action', () => {
    for (const job of jobs) {
      expect(runs(job)).toContain('rustup toolchain install');
      expect(uses(job).some((action) => action.startsWith('dtolnay/'))).toBe(false);
    }
  });
});

describe('the desktop scripts', () => {
  it('give the desktop no build script, so pnpm build never reaches Tauri', () => {
    expect(desktop.scripts).not.toHaveProperty('build');
    for (const name of ['check', 'web', 'bundle', 'e2e']) {
      expect(desktop.scripts).toHaveProperty(name);
    }
  });

  it('check the Rust shell from the root after building the front end it embeds, with fmt, a strict clippy and the locked tests', () => {
    expect(scriptOf(root.scripts, 'desktop:check')).toBe(
      [
        'pnpm --filter @uw/uw-desktop run web',
        `cd ${shell}`,
        'cargo fmt --check',
        'cargo clippy --all-targets --locked -- -D warnings -W clippy::too_many_lines -W clippy::cognitive_complexity',
        'cargo test --locked',
      ].join(' && '),
    );
    expect(root.scripts.verify).not.toContain('desktop:check');
  });

  it('install the toolchain from inside the shell, where its rust-toolchain.toml applies', () => {
    for (const job of jobs) {
      const install = (job.steps ?? []).find(
        (step) => step.run?.trim() === 'rustup toolchain install',
      );
      expect(install?.['working-directory']).toBe(shell);
    }
  });
});

describe('dependency updates for the desktop shell', () => {
  it('propose Cargo updates for the desktop crate every week', () => {
    const config = parse(readFileSync('.github/dependabot.yml', 'utf8')) as {
      updates?: { 'package-ecosystem'?: string; directory?: string; schedule?: unknown }[];
    };
    const cargo = (config.updates ?? []).find((entry) => entry['package-ecosystem'] === 'cargo');
    expect(cargo?.directory).toBe('/apps/uw-desktop/src-tauri');
    expect(cargo?.schedule).toEqual({ interval: 'weekly' });
  });
});
