import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { person } from '../testing/commands.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { screenProblems } from '../testing/screen-checks.ts';
import type { Database } from '@uw/db/client';
import { getHtml } from '../testing/views.ts';

function hrefsIn(document: Document): readonly (string | null)[] {
  return [...document.querySelectorAll('main a')].map((link) => link.getAttribute('href'));
}

async function rendersForAReader(db: Database): Promise<void> {
  const reader = await person(db, 'desktop-reader', 'viewer', '00-09');
  const page = await getHtml(db, reader.email, '/desktop');
  expect(page.status).toBe(200);
  expect(await screenProblems(page.text)).toEqual([]);
  const document = new JSDOM(page.text).window.document;
  expect(document.querySelector('main#main h1')?.textContent?.trim()).toBe('Desktop & Offline');
  expect(hrefsIn(document)).toContain('/access');
  expect(document.querySelector('main form')).toBeNull();
}

async function refusesWithoutASignIn(db: Database): Promise<void> {
  const page = await getHtml(db, 'nobody@example.org', '/desktop', {
    'cf-access-jwt-assertion': 'not-a-token',
  });
  expect(page.status).toBe(401);
  const document = new JSDOM(page.text).window.document;
  expect(document.querySelector('main#main h1')?.textContent?.trim()).not.toBe('Desktop & Offline');
  expect(hrefsIn(document)).not.toContain('/access');
}

describe.skipIf(!testServer)('OF the Desktop & Offline page on the web', () => {
  it('/desktop renders for a signed-in person and points hold requests to the access screen', () =>
    withAppDatabase(rendersForAReader));

  it('/desktop refuses a request with no signed-in person', () =>
    withAppDatabase(refusesWithoutASignIn));
});
