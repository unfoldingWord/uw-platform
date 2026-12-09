import { jsx } from 'hono/jsx';
import { describe, expect, it } from 'vitest';
import { Shell } from '@uw/ui/components/shell.tsx';
import { testFrame } from '@uw/ui/testing/frame';
import { appCssPath, manifestColours } from '@uw/ui/generated/app-css';
import { fontFiles } from '@uw/ui/generated/fonts';
import { markPath, markWhiteBase64, wordmarkPath } from '@uw/ui/generated/mark';
import { createApp } from '../app.tsx';
import { islandsJs, islandsPath, serviceWorkerJs } from '../generated/islands.ts';
import { recordingDeps } from '../testing/deps.ts';

function request(path: string, env: Readonly<Record<string, string>> = {}): Promise<Response> {
  return Promise.resolve(createApp(recordingDeps().deps).request(path, {}, env));
}

function offlineOf(on: boolean): string {
  const offline = { appCssPath, islandsPath, wordmarkPath, markPath, offline: on };
  return `const UW_OFFLINE=${JSON.stringify(offline)};\n`;
}

describe('the app is installable', () => {
  it('WB-7 the app is installable: a manifest with a start url, standalone display, theme colours from the tokens and an icon', async () => {
    const response = await request('/manifest.webmanifest');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/manifest+json');
    expect(response.headers.get('cache-control')).toBe('no-cache');
    expect(await response.json()).toEqual({
      name: 'unfoldingWord',
      short_name: 'unfoldingWord',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      theme_color: manifestColours.theme,
      background_color: manifestColours.background,
      icons: [
        { src: '/assets/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' },
      ],
    });
    const icon = await request('/assets/icon.svg');
    expect(icon.headers.get('content-type')).toBe('image/svg+xml');
    expect(icon.headers.get('cache-control')).toBe('public, max-age=86400');
    const svg = await icon.text();
    expect(svg).toContain(`<rect width="512" height="512" fill="${manifestColours.panel}"/>`);
    expect(svg).toContain(`href="data:image/png;base64,${markWhiteBase64}"`);
    expect(svg).not.toContain('<text');
  });

  it('WB-7 the service worker is served from the root with its scope header and no long cache', async () => {
    const response = await request('/sw.js');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('no-cache');
    expect(response.headers.get('service-worker-allowed')).toBe('/');
    const body = await response.text();
    const shell = [
      appCssPath,
      islandsPath,
      '/manifest.webmanifest',
      '/assets/icon.svg',
      markPath,
      wordmarkPath,
      ...fontFiles.map((font) => font.path),
    ];
    expect(body).toBe(
      `${offlineOf(false)}const UW_SHELL_ASSETS=${JSON.stringify(shell)};\n${serviceWorkerJs}`,
    );
  });
});

describe('an unchanged service worker is not sent again', () => {
  it('OF the service worker carries an etag and answers 304 when the browser already holds it', async () => {
    const first = await request('/sw.js', { OFFLINE_SYNC: 'on' });
    const etag = first.headers.get('etag');
    expect(etag).toMatch(/^"[0-9a-f]{32}"$/);
    const app = createApp(recordingDeps().deps);
    const again = await app.request(
      '/sw.js',
      { headers: { 'if-none-match': etag ?? '' } },
      { OFFLINE_SYNC: 'on' },
    );
    expect(again.status).toBe(304);
    expect(await again.text()).toBe('');
    const otherFlag = await request('/sw.js', { OFFLINE_SYNC: 'off' });
    expect(otherFlag.headers.get('etag')).not.toBe(etag);
  });
});

describe('the service worker learns whether offline sync is on', () => {
  it('OF the service worker is told offline sync is on only when the flag is on, with the shell paths its offline screens link', async () => {
    const on = await (await request('/sw.js', { OFFLINE_SYNC: 'on' })).text();
    expect(on.startsWith(offlineOf(true))).toBe(true);
    for (const flag of ['off', 'yes', 'ON']) {
      const off = await (await request('/sw.js', { OFFLINE_SYNC: flag })).text();
      expect(off.startsWith(offlineOf(false)), flag).toBe(true);
    }
  });
});

describe('the islands bundle and the shell links', () => {
  it('serves the islands bundle at its hashed path, immutable, and 404s any other bundle path', async () => {
    const response = await request(islandsPath);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(await response.text()).toBe(islandsJs);
    const stale = islandsPath.replace(/islands-\w+\.js$/, 'islands-000000000000.js');
    expect((await request(stale)).status).not.toBe(200);
  });

  it('WB-7 the shell links the manifest and the icon', async () => {
    const html = await jsx(Shell, {
      title: 'unfoldingWord',
      frame: testFrame(),
      current: '/',
      crumbs: [],
      stylesheet: appCssPath,
      script: islandsPath,
    }).toString();
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest"/>');
    expect(html).toContain('<link rel="icon" href="/assets/icon.svg" type="image/svg+xml"/>');
    expect(html).toContain(`<script type="module" src="${islandsPath}"></script>`);
  });
});
