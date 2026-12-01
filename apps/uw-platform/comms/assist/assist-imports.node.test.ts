import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const app = resolve(here, '../..');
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

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !entry.name.includes('.test.') ? [path] : [];
  });
}

const modelStep = /\/comms\/assist\/(?:run|workflow|apply|prompt|candidates)\.ts$/;

function importsModelStep(file: string): boolean {
  return importsOf(file).some((target) => modelStep.test(target));
}

describe('#254 CM-14 assist runs only from request_meeting_assist', () => {
  it.each([
    'cron/comms.ts',
    'cron/scheduled.ts',
    'queue/worker.ts',
    'comms/zoom/inbound.ts',
    'comms/calendar/inbound.ts',
    'comms/calendar/sync.ts',
    'comms/meetings/artifacts-workflow.ts',
    '../uw-ingest/index.ts',
  ])('CM-14 no cron or ingest file reaches comms/assist (%s)', (entry) => {
    const files = [...reachable(resolve(app, entry))];
    expect(files.length).toBeGreaterThan(1);
    expect(files.filter((file) => file.includes('/comms/assist/'))).toEqual([]);
  });

  it('CM-14 only the assist files and the Worker entry import a model step', () => {
    const importers = sourceFiles(app)
      .filter(importsModelStep)
      .map((file) => relative(app, file))
      .filter((file) => !file.startsWith('comms/assist/'));
    expect(importers).toEqual(['index.ts']);
  });

  it('CM-14 only request_meeting_assist starts the run', () => {
    const starters = sourceFiles(app)
      .filter((file) => /\bassist\.create\(/.test(readFileSync(file, 'utf8')))
      .map((file) => relative(app, file));
    expect(starters).toEqual(['comms/assist/commands.ts']);
  });
});
