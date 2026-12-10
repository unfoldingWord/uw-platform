import { Hono, type Context } from 'hono';
import { appCss, appCssPath } from '@uw/ui/generated/app-css';
import { fontFiles } from '@uw/ui/generated/fonts';
import { markBase64, markPath, wordmarkBase64, wordmarkPath } from '@uw/ui/generated/mark';
import type { AppEnv } from '../deps.ts';
import { offlineSyncOn, type Bindings } from '../env.ts';
import { editorCss, editorCssPath, editorJs, editorPath } from '../generated/editor.ts';
import { islandsJs, islandsPath, serviceWorkerJs } from '../generated/islands.ts';
import { iconSvg } from './icon.ts';
import { manifest } from './manifest.ts';

const immutable = 'public, max-age=31536000, immutable';
const javascript = 'text/javascript; charset=utf-8';
const shellAssets = [
  appCssPath,
  islandsPath,
  '/manifest.webmanifest',
  '/assets/icon.svg',
  markPath,
  wordmarkPath,
  ...fontFiles.map((font) => font.path),
];

function assetBytes(base64: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}
const stylesheets = [
  [appCssPath, appCss],
  [editorCssPath, editorCss],
] as const;
const scripts = [
  [islandsPath, islandsJs],
  [editorPath, editorJs],
] as const;
const workerJs = `const UW_SHELL_ASSETS=${JSON.stringify(shellAssets)};\n${serviceWorkerJs}`;

function offlineConstant(env: Bindings): string {
  const offline = { appCssPath, islandsPath, wordmarkPath, markPath, offline: offlineSyncOn(env) };
  return `const UW_OFFLINE=${JSON.stringify(offline)};\n`;
}

const workerTags = new Map<string, Promise<string>>();

async function tagOf(body: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body));
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0'));
  return `"${hex.join('').slice(0, 32)}"`;
}

function workerTag(body: string): Promise<string> {
  const known = workerTags.get(body);
  if (known !== undefined) return known;
  const tag = tagOf(body);
  workerTags.set(body, tag);
  return tag;
}

async function serveWorker(c: Context<AppEnv>): Promise<Response> {
  const body = `${offlineConstant(c.env)}${workerJs}`;
  const etag = await workerTag(body);
  const headers = {
    'content-type': javascript,
    'cache-control': 'no-cache',
    'service-worker-allowed': '/',
    etag,
  };
  if (c.req.header('if-none-match') === etag) return c.body(null, 304, headers);
  return c.body(body, 200, headers);
}

function hashedAssets(routes: Hono<AppEnv>): void {
  for (const [path, css] of stylesheets) {
    routes.get(path, (c) =>
      c.body(css, 200, {
        'content-type': 'text/css; charset=utf-8',
        'cache-control': immutable,
        'x-content-type-options': 'nosniff',
      }),
    );
  }
  for (const font of fontFiles) {
    const bytes = assetBytes(font.base64);
    routes.get(font.path, (c) =>
      c.body(bytes, 200, { 'content-type': 'font/woff2', 'cache-control': immutable }),
    );
  }
  for (const [path, base64] of [
    [markPath, markBase64],
    [wordmarkPath, wordmarkBase64],
  ] as const) {
    const bytes = assetBytes(base64);
    routes.get(path, (c) =>
      c.body(bytes, 200, { 'content-type': 'image/png', 'cache-control': immutable }),
    );
  }
  for (const [path, script] of scripts) {
    routes.get(path, (c) =>
      c.body(script, 200, { 'content-type': javascript, 'cache-control': immutable }),
    );
  }
}

export function assetRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  hashedAssets(routes);
  routes.get('/sw.js', serveWorker);
  routes.get('/manifest.webmanifest', (c) =>
    c.body(JSON.stringify(manifest()), 200, {
      'content-type': 'application/manifest+json',
      'cache-control': 'no-cache',
    }),
  );
  routes.get('/assets/icon.svg', (c) =>
    c.body(iconSvg(), 200, {
      'content-type': 'image/svg+xml',
      'cache-control': 'public, max-age=86400',
    }),
  );
  return routes;
}
