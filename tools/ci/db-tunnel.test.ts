import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const script = '.github/scripts/db-tunnel.sh';

function run(env: Readonly<Record<string, string>>) {
  const result = spawnSync('bash', [script], {
    env: { PATH: process.env.PATH ?? '', ...env },
    encoding: 'utf8',
    timeout: 4000,
  });
  return { status: result.status, out: `${result.stdout}${result.stderr}` };
}

function runWithDownload(body: string) {
  const temp = mkdtempSync(join(tmpdir(), 'db-tunnel-'));
  const ran = join(temp, 'ran');
  const curl = join(temp, 'curl');
  const download = `#!/usr/bin/env bash\ntouch "${ran}"\n${body}\n`;
  writeFileSync(join(temp, 'download'), download);
  writeFileSync(curl, `#!/usr/bin/env bash\ncp "${join(temp, 'download')}" "$3"\n`);
  chmodSync(curl, 0o755);
  try {
    const result = run({
      PATH: `${temp}:${process.env.PATH ?? ''}`,
      RUNNER_TEMP: temp,
      DATABASE_TUNNEL_HOST: 'db.example.org',
      DATABASE_TUNNEL_PORT: '15499',
      DATABASE_TUNNEL_CLIENT_ID: 'id',
      DATABASE_TUNNEL_CLIENT_SECRET: 'secret',
    });
    return { ...result, executed: existsSync(ran), kept: existsSync(join(temp, 'cloudflared')) };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

describe('FD-12 the migrate jobs reach a tunnel-only database', () => {
  it('FD-12 without a tunnel host the script does nothing, so migrations connect directly', () => {
    const { status, out } = run({});
    expect(status).toBe(0);
    expect(out).toContain('migrations connect to DATABASE_URL directly');
  });

  it('FD-12 a tunnel host without the Access service token fails before downloading anything', () => {
    const { status, out } = run({ DATABASE_TUNNEL_HOST: 'db.example.org' });
    expect(status).toBe(1);
    expect(out).toContain('DATABASE_TUNNEL_CLIENT_ID and DATABASE_TUNNEL_CLIENT_SECRET');
  });

  it('FD-12 both migrate jobs open the tunnel, gated, before they migrate', () => {
    for (const [file, place] of [
      ['.github/workflows/deploy-staging.yml', 'STAGING'],
      ['.github/workflows/deploy-production.yml', 'PRODUCTION'],
    ] as const) {
      const text = readFileSync(file, 'utf8');
      const tunnel = text.indexOf('bash .github/scripts/db-tunnel.sh');
      expect(tunnel, file).toBeGreaterThan(-1);
      expect(tunnel, file).toBeLessThan(text.indexOf('run: pnpm db:migrate'));
      expect(text).toContain(`vars.DATABASE_TUNNEL_HOST_${place}`);
    }
  });

  it('FD-12 a download that is not the pinned cloudflared is deleted and never run', () => {
    const { status, out, executed, kept } = runWithDownload('exit 0');
    expect(status).toBe(1);
    expect(out).toContain('does not match its pinned SHA-256');
    expect(executed).toBe(false);
    expect(kept).toBe(false);
  });

  it('FD-12 the script checks one pinned SHA-256 of one pinned version before it makes the download runnable', () => {
    const text = readFileSync(script, 'utf8');
    expect(text).toMatch(/^version="\d+\.\d+\.\d+"$/m);
    expect(text).toMatch(/^sha256="[0-9a-f]{64}"$/m);
    expect(text).not.toContain('CLOUDFLARED_VERSION');
    const download = text.indexOf('curl ');
    const check = text.indexOf('sha256sum --check');
    expect(download).toBeGreaterThan(-1);
    expect(check).toBeGreaterThan(download);
    expect(check).toBeLessThan(text.indexOf('chmod +x'));
    expect(check).toBeLessThan(text.indexOf('nohup'));
  });
});
