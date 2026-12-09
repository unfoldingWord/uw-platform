import type { DesktopStore } from '../store/owned-files.ts';
import { isTombstone, ledgerPort, ownedFiles, ownsText, type LedgerPort } from './ledger.ts';
import { renderFile } from './markdown.ts';
import type { FolderPort } from './port.ts';
import { folderPages, type PageFile } from './view.ts';

export const droppedEdit = (path: string) =>
  `${path} had a change that was not sent, but its page is no longer kept on this computer, so the file was removed.`;

async function readOf(port: FolderPort, path: string): Promise<string | null | undefined> {
  try {
    return await port.read(path);
  } catch {
    return undefined;
  }
}

function overwritable(port: LedgerPort, path: string, current: string): boolean {
  const file = port.owned.get(path);
  return isTombstone(file) || ownsText(file, current);
}

async function place(port: LedgerPort, path: string, file: PageFile, present: boolean) {
  const text = renderFile(file);
  const current = present ? await readOf(port, path) : null;
  if (current === undefined) return;
  if (current === text) await port.unchanged(path, text);
  else if (current === null || overwritable(port, path, current)) await port.write(path, text);
}

async function drop(port: LedgerPort, path: string, complete: boolean, notes: string[]) {
  const file = port.owned.get(path);
  if (file === undefined || (!complete && !isTombstone(file))) return;
  const current = await readOf(port, path);
  if (current === undefined && !isTombstone(file)) return;
  if (typeof current === 'string' && !isTombstone(file) && !ownsText(file, current)) {
    notes.push(droppedEdit(path));
  }
  await port.remove(path);
}

async function forgetAbsent(store: DesktopStore, port: LedgerPort, kept: Set<string>) {
  const gone = [...port.owned.keys()].filter((path) => !kept.has(path));
  await store.dropOwned(gone);
  for (const path of gone) port.owned.delete(path);
}

export async function mirrorFolder(
  store: DesktopStore,
  folder: FolderPort,
  skipped: ReadonlySet<string>,
  complete = true,
): Promise<string[]> {
  const { byPath } = await folderPages(store);
  const port = ledgerPort(store, folder, await ownedFiles(store));
  const present = new Set(await port.list());
  const notes: string[] = [];
  for (const [path, file] of byPath) {
    if (!skipped.has(path)) await place(port, path, file, present.has(path));
  }
  for (const path of present) {
    if (!byPath.has(path) && !skipped.has(path)) await drop(port, path, complete, notes);
  }
  await forgetAbsent(store, port, new Set([...present, ...byPath.keys()]));
  return notes;
}
