import type { ReplicaStore } from '@uw/sync-client/store';
import { parseFile, renderFile } from './markdown.ts';
import type { FolderPort } from './port.ts';
import { folderPages, inSensitiveArea, type PageFile } from './view.ts';

export type MirrorPort = FolderPort & {
  readonly unchanged?: (path: string, text: string) => void;
};

async function readOf(port: FolderPort, path: string): Promise<string | null | undefined> {
  try {
    return await port.read(path);
  } catch {
    return undefined;
  }
}

async function place(port: MirrorPort, path: string, file: PageFile, present: boolean) {
  const text = renderFile(file);
  const current = present ? await readOf(port, path) : null;
  if (current === text) port.unchanged?.(path, text);
  else if (current !== undefined) await port.write(path, text);
}

async function dropIfOurs(port: FolderPort, path: string): Promise<void> {
  if (inSensitiveArea(path)) return;
  const text = await readOf(port, path);
  if (typeof text === 'string' && (parseFile(text)?.uwId ?? null) !== null) {
    await port.remove(path);
  }
}

export async function mirrorFolder(
  store: ReplicaStore,
  port: MirrorPort,
  skipped: ReadonlySet<string>,
): Promise<void> {
  const { byPath } = await folderPages(store);
  const present = new Set(await port.list());
  for (const [path, file] of byPath) {
    if (!skipped.has(path)) await place(port, path, file, present.has(path));
  }
  for (const path of present) {
    if (!byPath.has(path) && !skipped.has(path)) await dropIfOurs(port, path);
  }
}
