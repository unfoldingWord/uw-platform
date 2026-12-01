import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { restatedFormats } from '../../packages/harness/github/formats.ts';
import { templatePersonas } from '../../packages/harness/templates/personas.ts';

const stock = Object.values(templatePersonas)
  .flat()
  .map((persona) => [`persona ${persona.slug}`, persona.bodyMd] as const);

function skillFiles(root: string): string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const path = join(root, entry.name);
    if (entry.isDirectory()) return skillFiles(path);
    return entry.name === 'SKILL.md' ? [path] : [];
  });
}

const skills = skillFiles('skills').map((path) => [path, readFileSync(path, 'utf8')] as const);

describe('PE-14 a page says what to judge, the code says how to report it', () => {
  it('finds at least one stock persona and one skill to check', () => {
    expect(stock.length).toBeGreaterThan(0);
    expect(skills.length).toBeGreaterThan(0);
  });

  it.each([...stock, ...skills])('%s restates no format the platform reads', (_name, text) => {
    expect(restatedFormats(text)).toEqual([]);
  });
});
