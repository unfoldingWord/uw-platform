import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const relativeImport =
  /(?:import|export)[^'"]*?from\s+['"](\.{1,2}\/[^'"]+)['"]|import\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g;

function importsOf(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  return [...text.matchAll(relativeImport)]
    .map((match) => match[1] ?? match[2] ?? '')
    .map((path) => resolve(dirname(file), path))
    .filter((path) => existsSync(path));
}

function reachable(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop() ?? '';
    if (seen.has(file)) continue;
    seen.add(file);
    queue.push(...importsOf(file));
  }
  return seen;
}

describe('#254 the unattended pipeline', () => {
  it.each([
    'artifacts-workflow.ts',
    '../zoom/inbound.ts',
    '../calendar/inbound.ts',
    '../calendar/sync.ts',
    '../../cron/comms.ts',
  ])('the artifacts workflow imports nothing from comms/assist (%s)', (entry) => {
    const files = [...reachable(resolve(here, entry))];
    expect(files.length).toBeGreaterThan(1);
    expect(files.filter((file) => file.includes('/comms/assist/'))).toEqual([]);
  });
});
