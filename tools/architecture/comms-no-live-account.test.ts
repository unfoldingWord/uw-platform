import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { repoFiles } from '../repo-files.ts';

const commsRoots = [
  'apps/uw-platform/comms/',
  'apps/uw-ingest/sources/',
  'apps/uw-platform/notify/zulip/',
];
const commsHelpers =
  /^apps\/uw-platform\/testing\/(?:meetings-rig|chat|assist-[a-z]+|comms-[a-z]+)\.ts$/;
const testCode = /(?:\.test\.tsx?$|\/testing\/)/;
const liveNetwork = /(?:^|[^.\w])fetch\s*\(|fetcher:\s*fetch\b|globalThis\.fetch\b/;
const vendorClient = /\b(?:zoomRecordings|calendarApi|chatDirectory)\(/;
const vendorFake = /\b(?:fakeZoomApi|fakeGoogleApi|fakeZulipDirectory)\(/;
const fakes = [
  'apps/uw-platform/comms/testing/fake-zoom-api.ts',
  'apps/uw-platform/comms/testing/fake-google-api.ts',
  'apps/uw-platform/comms/testing/fake-zulip-directory.ts',
];

function isCommsTest(path: string): boolean {
  const inComms = commsRoots.some((root) => path.startsWith(root)) || commsHelpers.test(path);
  return inComms && testCode.test(path) && /\.tsx?$/.test(path);
}

function liveReaches(path: string, source: string): string[] {
  const found: string[] = [];
  if (liveNetwork.test(source)) found.push(`${path} calls the network itself`);
  if (vendorClient.test(source) && !vendorFake.test(source)) {
    found.push(`${path} builds a vendor client without its fake`);
  }
  return found;
}

describe('CM-21 no Comms test needs a live account', () => {
  it('CM-21 no Comms test or helper calls the network, and every Zoom, Google or Zulip client it builds runs on a fake', () => {
    const tests = repoFiles().filter(isCommsTest);
    expect(tests.length).toBeGreaterThan(20);
    const found = tests.flatMap((path) => liveReaches(path, readFileSync(path, 'utf8')));
    expect(found).toEqual([]);
  });

  it('CM-21 each vendor has a fake that serves its API in memory', () => {
    for (const fake of fakes) {
      expect(existsSync(fake), fake).toBe(true);
      expect(liveNetwork.test(readFileSync(fake, 'utf8')), fake).toBe(false);
    }
  });

  it.each([
    ['a bare fetch', "const reply = await fetch('https://zoom.us/oauth/token');"],
    ['the global fetcher', 'const deps = { fetcher: fetch, timers };'],
    ['globalThis fetch', 'const reply = await globalThis.fetch(url);'],
    ['a client without a fake', 'const zoom = zoomRecordings(config, deps);'],
  ])('flags %s in a Comms test', (_name, source) => {
    expect(liveReaches('apps/uw-platform/comms/zoom/planted.test.ts', source)).not.toEqual([]);
  });

  it('passes a client built on its fake', () => {
    const source = 'const api = fakeZoomApi(world);\nconst zoom = zoomRecordings(config, api);';
    expect(liveReaches('apps/uw-platform/comms/zoom/planted.test.ts', source)).toEqual([]);
  });
});
