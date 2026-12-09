import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach } from 'vitest';
import { nodeSqlPort, type NodeSql } from './node-sql.ts';

export type DiskStores = { port(path?: string): NodeSql; file(): string };

export function useDiskStores(): DiskStores {
  const opened: NodeSql[] = [];
  const folders: string[] = [];
  afterEach(() => {
    for (const each of opened.splice(0)) each.close();
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
  });
  return {
    port: (path?: string) => {
      const made = nodeSqlPort(path);
      opened.push(made);
      return made;
    },
    file: () => {
      const folder = mkdtempSync(join(tmpdir(), 'uw-desktop-store-'));
      folders.push(folder);
      return join(folder, 'replica.sqlite');
    },
  };
}
