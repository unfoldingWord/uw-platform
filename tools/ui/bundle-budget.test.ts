import { dirname } from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';
import { build, type Metafile, type Plugin } from 'esbuild';
import { describe, expect, it } from 'vitest';

const budget = 300_000;
const workerEntry = 'apps/uw-platform/islands/worker/sw.ts';
const desktopEntry = 'apps/uw-desktop/src/main.ts';

const englishMessagesOnly: Plugin = {
  name: 'zod-english-messages-only',
  setup(builder) {
    builder.onLoad({ filter: /[\\/]zod[\\/]v4[\\/]locales[\\/]index\.js$/ }, (args) => ({
      contents: "export { default as en } from './en.js';",
      resolveDir: dirname(args.path),
      loader: 'js',
    }));
  },
};

type Bundle = { readonly text: string; readonly metafile: Metafile };

async function bundled(
  entry: string,
  format: 'esm' | 'iife',
  conditions: string[],
): Promise<Bundle> {
  const result = await build({
    entryPoints: [entry],
    bundle: true,
    minify: true,
    write: false,
    metafile: true,
    legalComments: 'none',
    target: 'es2022',
    format,
    conditions,
    jsx: 'automatic',
    jsxImportSource: 'hono/jsx',
    logLevel: 'silent',
    plugins: [englishMessagesOnly],
  });
  return { text: result.outputFiles[0]?.text ?? '', metafile: result.metafile };
}

function brotliBytes(text: string): number {
  return brotliCompressSync(Buffer.from(text), {
    params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
  }).length;
}

const banned = [
  /(^|node_modules\/)drizzle-orm\//,
  /(^|node_modules\/)echarts\//,
  /(^|node_modules\/)zrender\//,
  /^packages\/db\//,
  /^packages\/harness\//,
  /^node:/,
];

function bannedIn(metafile: Metafile): string[] {
  const paths = Object.entries(metafile.inputs).flatMap(([path, input]) => [
    path,
    ...input.imports.map((imported) => imported.path),
  ]);
  return [...new Set(paths)].filter((path) => banned.some((pattern) => pattern.test(path)));
}

const workerBundle = bundled(workerEntry, 'iife', ['worker']);

describe('the service worker stays small and carries no server code', () => {
  it('stays under 300,000 bytes of brotli', async () => {
    const size = brotliBytes((await workerBundle).text);
    expect(size).toBeGreaterThan(100_000);
    expect(size).toBeLessThan(budget);
  }, 120_000);

  it('bundles no Drizzle, chart, database, kernel or Node module', async () => {
    expect(bannedIn((await workerBundle).metafile)).toEqual([]);
  }, 120_000);

  it('bundles no Drizzle, chart, database, kernel or Node module into the desktop app', async () => {
    expect(bannedIn((await bundled(desktopEntry, 'esm', [])).metafile)).toEqual([]);
  }, 120_000);

  it.each([
    'node_modules/.pnpm/drizzle-orm@0.45.0/node_modules/drizzle-orm/index.js',
    'node_modules/.pnpm/echarts@6.1.0/node_modules/echarts/index.js',
    'node_modules/.pnpm/zrender@6.0.0/node_modules/zrender/index.js',
    'packages/db/client.ts',
    'packages/harness/index.ts',
  ])('names %s when it enters a bundle', (path) => {
    const metafile: Metafile = {
      inputs: { [path]: { bytes: 1, imports: [] } },
      outputs: {},
    };
    expect(bannedIn(metafile)).toEqual([path]);
  });

  it('names a Node module a bundle imports', () => {
    const imports = [
      { path: 'node:async_hooks', kind: 'import-statement' as const, external: true },
    ];
    const metafile: Metafile = { inputs: { 'a.ts': { bytes: 1, imports } }, outputs: {} };
    expect(bannedIn(metafile)).toEqual(['node:async_hooks']);
  });
});
