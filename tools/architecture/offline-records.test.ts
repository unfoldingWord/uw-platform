import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const prd = readFileSync('docs/PRD.md', 'utf8');
const decisions = readFileSync('docs/decisions.md', 'utf8');
const architecture = readFileSync('docs/architecture.md', 'utf8');
const exceptions = readFileSync('docs/exceptions.md', 'utf8').split('\n');

const testRoots = ['apps/uw-platform', 'packages/db', 'packages/sync-client'];

function testFiles(root: string): string[] {
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((path) => /\.test\.tsx?$/.test(path) && !path.includes('node_modules'))
    .map((path) => join(root, path));
}

const testText = testRoots
  .flatMap(testFiles)
  .map((path) => readFileSync(path, 'utf8'))
  .join('\n');

function offlineRows(): string[] {
  return prd.split('\n').filter((line) => /^\| OF-\d+ \|/.test(line));
}

function provenBy(row: string): string[] {
  const cells = row.split(' | ');
  const last = cells.at(-1) ?? '';
  return [...last.matchAll(/`([^`]+)`/g)].map((match) => match[1] ?? '');
}

function section(text: string, start: string, end: string): string {
  const from = text.indexOf(start);
  return from === -1 ? '' : text.slice(from, text.indexOf(end, from));
}

describe('offline sync records its rules, its requirements and the exception it takes', () => {
  it('names the offline issue and its decision in the PRD', () => {
    expect(prd).toMatch(/^Issue: #196 \(sync manifest and offline\)\. Rules: ADR 0066\.$/m);
  });

  it('lists the OF requirements, each proven by a test that exists under that name', () => {
    const rows = offlineRows();
    expect(rows.map((row) => row.split(' | ')[0])).toEqual(
      Array.from({ length: 14 }, (_, index) => `| OF-${String(index + 1)}`),
    );
    for (const row of rows) {
      const names = provenBy(row);
      expect(names.length).toBeGreaterThan(0);
      for (const name of names) expect(testText).toContain(name);
    }
  });

  it('answers open question 12 by the owner and keeps question 8 open', () => {
    expect(prd).toMatch(/^\| 12 \| Answered 2026-12-08 by the owner: .*ADR 0066.*\|$/m);
    expect(prd).toMatch(/^\| 8 \| Does a native phone app follow/m);
  });

  it('records ADR 0066 and marks the entries it changes', () => {
    expect(decisions).toContain('## 0066 Offline: the browser is the first replica');
    const adr0033 = section(decisions, '## 0033 ', '\n---');
    expect(adr0033).toMatch(/\*\*Changes \/ changed by\.\*\* .*0066/);
    expect(decisions).toMatch(/^\| P32 \| .*0066.*\|$/m);
  });

  it('describes the built browser replica in Part 1 and only the desktop app in Part 2', () => {
    const partOne = section(architecture, '# Part 1.', '# Part 2.');
    expect(partOne).toContain('Offline sync and the browser replica');
    expect(partOne).toContain('A new offline table');
    expect(architecture).not.toContain('caches the shell and shows a push');
  });

  it('numbers the architecture sections in order, with no number used twice', () => {
    const numbers = [...architecture.matchAll(/^## (\d+)\. /gm)].map((match) => Number(match[1]));
    expect(numbers).toEqual(Array.from({ length: numbers.length }, (_, index) => index + 1));
  });

  it('records the personal replica routes as an exception', () => {
    const rows = exceptions.filter(
      (line) =>
        line.startsWith('| 2026-12-08 |') && line.includes('apps/uw-platform/sync/routes.ts'),
    );
    expect(rows).toHaveLength(1);
  });
});
