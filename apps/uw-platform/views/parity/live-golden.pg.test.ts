import { readdirSync, readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import type { Database } from '@uw/db/client';
import { appCss } from '@uw/ui/generated/app-css';
import { testServer, withAppDatabase } from '../../testing/postgres.ts';
import { getHtml } from '../../testing/views.ts';
import {
  parityPeople,
  parityWorld,
  renderedAt,
  type ParityPerson,
} from '../../testing/parity-world.ts';
import { parityPaths } from './paths.ts';

const clock = { now: () => renderedAt };
const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const encodedUuid = /[0-9a-f]{8}_2d_[0-9a-f]{4}_2d_[0-9a-f]{4}_2d_[0-9a-f]{4}_2d_[0-9a-f]{12}/g;
const instant = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g;
const dateTime = /\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/g;
const nonce = /(nonce|data-style-nonce)="[^"]*"/g;
const sourceNonce = /'nonce-[^']*'/g;
const assetHash = /(\/assets\/[a-z-]+)-[0-9a-f]{8,}(\.[a-z]+)/g;
const latency = /db \d+ ms/g;
const shortIds = /(parity|page|task|row)-[0-9a-f]{8}\b/g;
const unstyledOnHead = ['font-normal', 'group'];

function numbered(text: string, pattern: RegExp, label: string): string {
  const seen = new Map<string, number>();
  return text.replace(pattern, (found) => {
    const known = seen.get(found) ?? seen.size + 1;
    seen.set(found, known);
    return `${label}-${known}`;
  });
}

function normalised(text: string): string {
  const fixed = text
    .replace(encodedUuid, (found) => found.replaceAll('_2d_', '-'))
    .replace(instant, 'DATETIME')
    .replace(dateTime, 'DATETIME')
    .replace(nonce, '$1="NONCE"')
    .replace(sourceNonce, "'nonce-NONCE'")
    .replace(assetHash, '$1-HASH$2')
    .replace(latency, 'db N ms');
  return numbered(numbered(fixed, uuid, 'uuid'), shortIds, 'short');
}

async function rendered(db: Database, who: ParityPerson): Promise<Map<string, string>> {
  const world = await parityWorld(db);
  const pages = new Map<string, string>();
  for (const { name, path } of parityPaths(world.task)) {
    const page = await getHtml(db, who.email, path, {}, clock);
    pages.set(name, `<!-- ${page.status} ${normalised(path)} -->\n${normalised(page.text)}`);
  }
  return pages;
}

function classesOf(html: string): Set<string> {
  const document = new JSDOM(html).window.document;
  const tokens = [...document.querySelectorAll('[class]')].flatMap((node) => [...node.classList]);
  return new Set(tokens);
}

function escaped(token: string): string {
  return token.replace(/[^a-zA-Z0-9_-]/g, (char) => `\\${char}`);
}

function unstyled(classes: Iterable<string>): string[] {
  return [...classes].filter((token) => !hasBoundary(appCss, `.${escaped(token)}`));
}

function hasBoundary(css: string, selector: string): boolean {
  let from = css.indexOf(selector);
  while (from >= 0) {
    const next = css[from + selector.length] ?? '';
    if (!/[a-zA-Z0-9_\\-]/.test(next)) return true;
    from = css.indexOf(selector, from + 1);
  }
  return false;
}

function pinsEveryPath(who: ParityPerson) {
  return withAppDatabase(async (db) => {
    const pages = await rendered(db, who);
    for (const [name, html] of pages) {
      await expect(html, name).toMatchFileSnapshot(`./goldens/${who.key}/${name}.html`);
    }
  });
}

const goldens = new URL('./goldens/', import.meta.url);

function goldenPages(who: ParityPerson): string[] {
  const folder = new URL(`${who.key}/`, goldens);
  return readdirSync(folder)
    .filter((name) => name.endsWith('.html'))
    .map((name) => readFileSync(new URL(name, folder), 'utf8'));
}

function goldenClasses(): Set<string> {
  const pages = parityPeople.flatMap(goldenPages);
  return new Set(pages.flatMap((html) => [...classesOf(html)]));
}

const [writer, reader] = parityPeople;

describe.skipIf(!testServer || writer === undefined || reader === undefined)(
  'live goldens pin every parity path before any view code moves',
  () => {
    it('renders every parity path for a writer exactly as its golden', () =>
      pinsEveryPath(writer as ParityPerson));

    it('renders every parity path for a read-only reader exactly as its golden', () =>
      pinsEveryPath(reader as ParityPerson));
  },
);

describe('the goldens are styled by the built stylesheet', () => {
  it("uses no class, in the writer's or the reader's goldens, that the built stylesheet lacks beyond the two unstyled on HEAD, so no @source line is missed", () => {
    const count = parityPaths('task').length;
    expect(parityPeople.map((who) => goldenPages(who).length)).toEqual([count, count]);
    expect(unstyled(goldenClasses()).sort()).toEqual(unstyledOnHead);
  });
});

function golden(who: ParityPerson, name: string): string {
  return readFileSync(new URL(`${who.key}/${name}.html`, goldens), 'utf8');
}

describe('the goldens pin filled server-only regions, not only their empty branch', () => {
  it('shows the writer a policy reading and a waiting suggestion on the policy page', () => {
    const policy = golden(writer as ParityPerson, 'page-policy');
    expect(policy).toContain('>Enforcement<');
    expect(policy).toContain('data-suggestions-waiting');
  });

  it('shows the writer a waiting review set and a kept favourite on the page', () => {
    const page = golden(writer as ParityPerson, 'page');
    expect(page).toContain('data-review-sets-waiting');
    expect(page).toMatch(/data-favourite="[^"]*"[^>]*aria-pressed="true"/);
  });
});
