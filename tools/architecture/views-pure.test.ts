import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { repoFiles } from '../repo-files.ts';

const source = /\.tsx?$/;
const testSource = /\.test\.tsx?$/;
const viewCode = /^packages\/views\/(?!testing\/)/;
const liveLoaders = ['page-shown.ts', 'page-stored.tsx', 'wiki-tree.ts'].map(
  (name) => `apps/uw-platform/views/parts/${name}`,
);
const loaderShape =
  /^(?:packages\/offline-ui\/load\/|apps\/uw-platform\/views\/.+-(?:scene|loader)\.ts$)/;
const isLoader = (path: string): boolean => loaderShape.test(path) || liveLoaders.includes(path);

const honoImport = /from\s+['"](hono[^'"]*)['"]/g;
const viewHono = /^hono\/(?:jsx|html)(?:\/|$)/;

function importsServerHono(text: string): boolean {
  return [...text.matchAll(honoImport)].some(([, name]) => !viewHono.test(name ?? ''));
}

const serverTypes: readonly (readonly [(text: string) => boolean, string])[] = [
  [importsServerHono, 'imports hono beyond jsx and html'],
  [(text) => /\bContext</.test(text), 'reads a Hono Context'],
  [(text) => /\bPrincipal\b/.test(text), 'sees a principal'],
  [(text) => /\bExecutor\b/.test(text), 'holds a database executor'],
];
const drawImport = /from\s+['"][^'"]*\bviews\/[a-z-]+\/(?:draw|assemble)(?:\.ts|\.tsx)?['"]/;

function viewProblems(path: string, text: string): string[] {
  if (viewCode.test(path)) {
    return serverTypes.filter(([found]) => found(text)).map(([, why]) => `${path} ${why}`);
  }
  if (isLoader(path) && drawImport.test(text)) {
    return [`${path} is a loader and draws or assembles; only the host glue does`];
  }
  return [];
}

function treeProblems(): string[] {
  return repoFiles()
    .filter((path) => source.test(path) && !testSource.test(path) && !path.includes('node_modules'))
    .filter((path) => viewCode.test(path) || isLoader(path))
    .flatMap((path) => viewProblems(path, readFileSync(path, 'utf8')));
}

describe('the views are pure', () => {
  it.each([
    ["import { Hono } from 'hono';", 'imports hono beyond jsx and html'],
    ["import type { Context } from 'hono';", 'imports hono beyond jsx and html'],
    ["import { html } from 'hono/helper/html';", 'imports hono beyond jsx and html'],
    ["import { cors } from 'hono/cors';", 'imports hono beyond jsx and html'],
    ['type Reads = (c: Context<AppEnv>) => void;', 'reads a Hono Context'],
    ['const reader: Principal = actor;', 'sees a principal'],
    ['function rows(db: Executor) {}', 'holds a database executor'],
  ])('flags a view that writes %j', (text, why) => {
    expect(viewProblems('packages/views/page/draw.tsx', text)).toEqual([
      `packages/views/page/draw.tsx ${why}`,
    ]);
  });

  it.each([
    "import type { Child } from 'hono/jsx';",
    "import { jsx } from 'hono/jsx/jsx-runtime';",
    "import { raw } from 'hono/html';",
    "import { z } from 'zod';",
    'const principalName = known.value;',
  ])('passes a view that writes %j', (text) => {
    expect(viewProblems('packages/views/page/draw.tsx', text)).toEqual([]);
  });
});

describe('every loader, the copy loaders and the named live loaders, stops at Facts', () => {
  it.each([
    ['packages/offline-ui/load/page.ts', "import { drawPage } from '@uw/views/page/draw';"],
    ['packages/offline-ui/load/page.ts', "import { assemblePage } from '@uw/views/page/assemble';"],
    [
      'apps/uw-platform/views/parts/task-scene.ts',
      "import { drawTask } from '../../../../packages/views/task/draw.tsx';",
    ],
    [
      'apps/uw-platform/views/parts/page-shown.ts',
      "import { drawPage } from '@uw/views/page/draw';",
    ],
    [
      'apps/uw-platform/views/parts/page-stored.tsx',
      "import { assemblePage } from '@uw/views/page/assemble';",
    ],
    [
      'apps/uw-platform/views/parts/wiki-tree.ts',
      "import { drawWiki } from '@uw/views/wiki/draw';",
    ],
  ])('flags the loader %s that draws or assembles', (path, text) => {
    expect(viewProblems(path, text)).toHaveLength(1);
  });

  it.each([
    ['packages/offline-ui/load/page.ts', "import type { PageFacts } from '@uw/views/page/facts';"],
    ['packages/offline-ui/screens/render.tsx', "import { drawPage } from '@uw/views/page/draw';"],
    ['apps/uw-platform/views/screens/page.tsx', "import { drawPage } from '@uw/views/page/draw';"],
  ])('passes %s, which returns Facts or is host glue', (path, text) => {
    expect(viewProblems(path, text)).toEqual([]);
  });

  it('finds no impure view and no loader that draws in the tree', () => {
    expect(treeProblems()).toEqual([]);
  });
});
