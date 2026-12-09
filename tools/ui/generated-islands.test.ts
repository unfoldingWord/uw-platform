import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { eventNameSchema, harnessCommandSchemas } from '../../packages/contracts/index.ts';
import {
  islandsJs,
  islandsPath,
  serviceWorkerJs,
} from '../../apps/uw-platform/generated/islands.ts';

describe('the islands bundle', () => {
  it('the committed islands bundle and service worker are the current build', () => {
    expect(() =>
      execFileSync('node', ['tools/ui/build-islands.ts', '--check'], { stdio: 'pipe' }),
    ).not.toThrow();
    const hash = createHash('sha256').update(islandsJs).digest('hex').slice(0, 12);
    expect(islandsPath).toBe(`/assets/islands-${hash}.js`);
  }, 120_000);

  it('turns off the schema compiler before the first contract schema is built, so the policy needs no eval', () => {
    const names = [...Object.keys(harnessCommandSchemas), ...eventNameSchema.options];
    const built = names.map((name) => islandsJs.indexOf(`"${name}"`)).filter((at) => at >= 0);
    expect(built.length).toBeGreaterThan(0);
    expect(islandsJs).toMatch(/jitless:!0/);
    expect(islandsJs.indexOf('jitless:!0')).toBeLessThan(Math.min(...built));
  });

  it('names no kernel or database module and carries no comment', () => {
    for (const built of [islandsJs, serviceWorkerJs]) {
      expect(built).not.toMatch(/@uw\/(?:harness|db)\b|packages\/(?:harness|db)\//);
      expect(built).not.toMatch(/\/\*!|@license|@preserve|sourceMappingURL/);
    }
  });

  it('leaves the shell asset list to the route, so a stylesheet change never stales the bundle', () => {
    expect(serviceWorkerJs).toContain('UW_SHELL_ASSETS');
    expect(serviceWorkerJs).not.toMatch(/\/assets\/app-[0-9a-f]{12}\.css/);
  });

  it('OF leaves offline sync to the injected flag, and turns off the schema compiler in the worker before any schema', () => {
    expect(serviceWorkerJs).toContain('UW_OFFLINE');
    expect(serviceWorkerJs).toMatch(/jitless:!0/);
    const firstSchema = serviceWorkerJs.search(/"create_page"|"update_page"/);
    expect(firstSchema).toBeGreaterThan(0);
    expect(serviceWorkerJs.indexOf('jitless:!0')).toBeLessThan(firstSchema);
    expect(serviceWorkerJs).not.toMatch(/\/assets\/islands-[0-9a-f]{12}\.js/);
  });
});

describe('the service worker bundle', () => {
  it('OF the service worker starts in a worker scope with no document, as a browser runs it', () => {
    const listened: string[] = [];
    const scope = {
      addEventListener: (type: string) => listened.push(type),
      location: new URL('https://uw.example/sw.js'),
      registration: {},
      clients: {},
    };
    const offline = {
      appCssPath: '/a.css',
      islandsPath: '/i.js',
      wordmarkPath: '/w.png',
      markPath: '/m.png',
      offline: true,
    };
    const source = `const UW_OFFLINE=${JSON.stringify(offline)};\nconst UW_SHELL_ASSETS=[];\n${serviceWorkerJs}`;
    const globals = {
      self: scope,
      TextEncoder,
      TextDecoder,
      URL,
      Response,
      Request,
      Headers,
      crypto,
    };
    expect(() => runInNewContext(source, { ...globals, globalThis: globals })).not.toThrow();
    expect(listened).toEqual(
      expect.arrayContaining(['install', 'activate', 'fetch', 'push', 'message']),
    );
  });
});
