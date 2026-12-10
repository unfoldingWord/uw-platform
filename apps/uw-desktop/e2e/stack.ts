import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
const desktop = dirname(here);
const tauri = join(desktop, 'src-tauri');

export const ORIGIN = 'http://127.0.0.1:8787';
export const DRIVER = 'http://127.0.0.1:4444';
export const application = join(tauri, 'target', 'debug', 'uw-desktop');

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

export async function until<T>(check: () => Promise<T | null>, what: string, ms = 60_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const seen = await check().catch(() => null);
    if (seen !== null) return seen;
    await sleep(500);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

function exec(command: string, args: readonly string[], cwd: string, env = process.env): void {
  const done = spawnSync(command, args, { cwd, env, stdio: 'inherit' });
  if (done.status !== 0) throw new Error(`${command} ${args.join(' ')} failed`);
}

export function buildApp(): void {
  exec('pnpm', ['run', 'web'], desktop);
  exec('cargo', ['build', '--locked'], tauri, { ...process.env, UW_DESKTOP_ORIGIN: ORIGIN });
}

export async function bundleServer(outfile: string): Promise<void> {
  await build({
    entryPoints: [join(here, 'server.ts')],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    jsx: 'automatic',
    jsxImportSource: 'hono/jsx',
    logLevel: 'warning',
    banner: {
      js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
    },
  });
}

async function reachable(url: string): Promise<boolean> {
  return fetch(url, { signal: AbortSignal.timeout(2000) }).then(
    () => true,
    () => false,
  );
}

function ready(child: ChildProcess, what: string): Promise<void> {
  return new Promise((done, fail) => {
    child.stdout?.on('data', (chunk: Buffer) => {
      if (chunk.toString().includes('READY')) done();
    });
    child.on('exit', (code) => fail(new Error(`${what} stopped with code ${String(code)}`)));
  });
}

export async function startServer(file: string, env: Record<string, string>): Promise<void> {
  const child = spawn('node', [file], {
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await ready(child, 'the platform server');
  child.removeAllListeners('exit');
}

export async function stopServer(file: string): Promise<void> {
  spawnSync('pkill', ['-9', '-f', file]);
  await until(async () => ((await reachable(`${ORIGIN}/health/probe`)) ? null : true), 'stop');
}

function driverPath(): string {
  const home = join(process.env['HOME'] ?? '', '.cargo', 'bin', 'tauri-driver');
  const found = spawnSync('which', ['tauri-driver'], { encoding: 'utf8' }).stdout.trim();
  if (found !== '') return found;
  if (existsSync(home)) return home;
  throw new Error('tauri-driver is not installed. Run: cargo install tauri-driver --locked');
}

export async function startDriver(env: Record<string, string>): Promise<string> {
  const path = driverPath();
  spawn(path, [], { env: { ...process.env, ...env }, stdio: 'ignore', detached: false });
  await until(async () => ((await reachable(`${DRIVER}/status`)) ? true : null), 'tauri-driver');
  return path;
}

export function stopDriver(path: string): void {
  spawnSync('pkill', ['-9', '-f', application]);
  spawnSync('pkill', ['-9', '-f', path]);
  spawnSync('pkill', ['-9', '-f', 'WebKitWebDriver']);
}
