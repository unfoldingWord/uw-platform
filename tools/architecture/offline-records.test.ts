import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const prd = readFileSync('docs/PRD.md', 'utf8');
const decisions = readFileSync('docs/decisions.md', 'utf8');
const architecture = readFileSync('docs/architecture.md', 'utf8');
const exceptions = readFileSync('docs/exceptions.md', 'utf8').split('\n');
const context = readFileSync('CONTEXT.md', 'utf8');

const testRoots = [
  'apps/uw-platform',
  'packages/db',
  'packages/sync-client',
  'packages/offline-ui',
  'apps/uw-desktop',
];

function testFiles(root: string): string[] {
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter(
      (path) =>
        /\.test\.tsx?$/.test(path) &&
        !path.includes('node_modules') &&
        !path.startsWith('src-tauri/target/'),
    )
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
    expect(prd).toMatch(
      /^Issue: #196 \(sync manifest and offline\)\. Rules: ADR 0066, ADR 0067\.$/m,
    );
  });

  it('lists the OF requirements, each proven by a test that exists under that name', () => {
    const rows = offlineRows();
    expect(rows.map((row) => row.split(' | ')[0])).toEqual(
      Array.from({ length: 22 }, (_, index) => `| OF-${String(index + 1)}`),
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

describe('the desktop app records its decision, its shape, its words and what the owner deferred', () => {
  it('records ADR 0067 for the desktop app and marks ADR 0066 as changed by it', () => {
    expect(decisions).toContain('## 0067 Desktop: a Tauri app that shows the local screens');
    const adr0066 = section(decisions, '## 0066 ', '## 0067 ');
    expect(adr0066).toMatch(/\*\*Changes \/ changed by\.\*\* .*0067/);
    expect(adr0066).not.toContain('which desktop host that will be is not decided');
  });

  it('describes the built browser replica and desktop app in Part 1, and in Part 2 only what remains', () => {
    const partOne = section(architecture, '# Part 1.', '# Part 2.');
    expect(partOne).toContain('Offline sync, the browser replica and the desktop app');
    expect(partOne).toContain('A new offline table');
    expect(partOne).toContain('**Sensitive holds.**');
    expect(partOne).toContain('**The desktop shell**');
    expect(partOne).toContain('**The markdown folder**');
    expect(architecture).not.toContain('caches the shell and shows a push');
    const partTwo = architecture.slice(architecture.indexOf('# Part 2.'));
    const desktop = section(partTwo, '. Desktop and offline', '\n## ');
    expect(desktop).not.toContain('Its host is not decided');
    expect(desktop).not.toContain('The sensitive opt-in');
    expect(desktop).toContain('disk encryption');
  });

  it('says in the PRD that disk encryption is deferred by the owner, and the desktop is built', () => {
    const offline = section(prd, '### Desktop & Offline', '### Observability');
    expect(offline).toContain('deferred by owner ruling');
    expect(offline).not.toContain('will need disk encryption before it registers');
    expect(offline).not.toMatch(/Not built:\*\* the desktop app/);
    expect(prd).not.toContain('disk encryption is required.');
  });

  it('says who grants, declines and revokes a hold as the hold commands decide it', () => {
    const shell = section(architecture, '**Sensitive holds.**', '\n- ');
    expect(shell).not.toContain('a grant or decline asks `can()` for `admin` on the area, refuses');
    expect(shell).toContain('a grant also refuses the holder (`second_admin_required`)');
    const word = section(context, '**Sensitive hold**:', '_Avoid_');
    expect(word).not.toContain('other than that person grants, declines or revokes it');
    expect(word).toContain('that person, an admin of the area or an org admin revokes it');
    const rule = 'An admin of the area who asked for it may decline it, never grant it.';
    expect(section(prd, '### Desktop & Offline', '### Observability')).toContain(rule);
    expect(section(decisions, '## 0067 ', '\n## ')).toContain(rule);
  });

  it('defines the desktop words in CONTEXT.md', () => {
    for (const word of [
      'Desktop replica',
      'Sensitive hold',
      'Markdown folder',
      'Protocol version',
    ]) {
      expect(context.split('\n')).toContain(`**${word}**:`);
    }
  });
});
