import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

type Reference = { file: string; line: number; target: string; note: string };
type Update = {
  'package-ecosystem'?: string;
  directory?: string;
  directories?: string[];
  schedule?: { interval?: string };
};

const workflows = '.github/workflows';
const actions = '.github/actions';
const dependabot = '.github/dependabot.yml';

function yamlFiles(): string[] {
  const composite = readdirSync(actions, { recursive: true, encoding: 'utf8' })
    .filter((name) => /(^|\/)action\.ya?ml$/.test(name))
    .map((name) => join(actions, name));
  const flows = readdirSync(workflows)
    .filter((name) => /\.ya?ml$/.test(name))
    .map((name) => join(workflows, name));
  return [...flows, ...composite].sort();
}

function referencesIn(file: string): Reference[] {
  return readFileSync(file, 'utf8')
    .split('\n')
    .flatMap((text, index) => {
      const target = /^\s*(?:- )?uses: (\S+)/.exec(text)?.[1];
      const note = text.split(' # ')[1]?.trim() ?? '';
      return target === undefined ? [] : [{ file, line: index + 1, target, note }];
    });
}

function external(): Reference[] {
  return yamlFiles()
    .flatMap(referencesIn)
    .filter((reference) => !reference.target.startsWith('./'));
}

function place(reference: Reference): string {
  return `${reference.file}:${String(reference.line)} ${reference.target}`;
}

describe('every action a workflow runs is the exact commit that was read', () => {
  it('finds the action references of every workflow and of the composite setup action', () => {
    expect(yamlFiles()).toContain(join(actions, 'setup/action.yml'));
    expect(yamlFiles().length).toBeGreaterThan(1);
    expect(external().length).toBeGreaterThan(0);
  });

  it('every action outside this repository is pinned to a full commit SHA, never a tag or a branch', () => {
    const loose = external().filter(
      (reference) => !/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/.test(reference.target),
    );
    expect(loose.map(place)).toEqual([]);
  });

  it('every pin names the exact version it was taken from, so an update can be read', () => {
    const unnamed = external().filter((reference) => !/^v\d+\.\d+\.\d+$/.test(reference.note));
    expect(unnamed.map(place)).toEqual([]);
  });

  it('one action is pinned to one commit everywhere', () => {
    const commits = new Map<string, Set<string>>();
    for (const reference of external()) {
      const [name = '', commit = ''] = reference.target.split('@');
      commits.set(name, (commits.get(name) ?? new Set<string>()).add(commit));
    }
    const split = [...commits].filter(([, pinned]) => pinned.size > 1).map(([name]) => name);
    expect(split).toEqual([]);
  });

  it('the pins are kept current every week, in the workflows and in the composite action', () => {
    expect(existsSync(dependabot)).toBe(true);
    const config = parse(readFileSync(dependabot, 'utf8')) as { updates?: Update[] };
    const update = (config.updates ?? []).find(
      (entry) => entry['package-ecosystem'] === 'github-actions',
    );
    expect(update?.schedule?.interval).toBe('weekly');
    const covered = update?.directories ?? [update?.directory ?? ''];
    expect(covered).toContain('/');
    expect(covered).toContain('/.github/actions/setup');
  });
});
