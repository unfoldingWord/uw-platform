import type { FolderLedger, OwnedFile } from '../store/owned-files.ts';
import { parseFile } from './markdown.ts';
import { inFolder } from './parked.ts';
import type { FolderPort } from './port.ts';
import { areaOfPath } from './view.ts';

export type Owned = Map<string, OwnedFile>;
export type Base = { readonly version: number; readonly title: string; readonly bodyMd: string };
export type LedgerPort = FolderPort & {
  readonly owned: Owned;
  readonly unchanged: (path: string, text: string) => Promise<void>;
  readonly settle: (path: string, text: string) => Promise<void>;
};

export async function ownedFiles(ledger: FolderLedger): Promise<Owned> {
  return new Map((await inFolder(ledger)).map((file) => [file.path, file]));
}

function ownedOf(path: string, text: string): OwnedFile {
  const parsed = parseFile(text);
  const pageId = parsed?.uwId ?? null;
  const version = parsed?.uwVersion ?? null;
  return { path, pageId, area: areaOfPath(path), version, text, next: null };
}

export function isTombstone(file: OwnedFile | undefined): boolean {
  return file !== undefined && file.text === null && file.next === null;
}

export function ownsText(file: OwnedFile | undefined, text: string): boolean {
  return file !== undefined && (file.text === text || file.next === text);
}

export function baseOf(file: OwnedFile | undefined, pageId: string): Base | null {
  const parsed = file?.text == null ? null : parseFile(file.text);
  if (parsed === null || parsed.uwId !== pageId) return null;
  if (parsed.uwVersion === null || parsed.title === null) return null;
  return { version: parsed.uwVersion, title: parsed.title, bodyMd: parsed.bodyMd };
}

export function ledgerPort(ledger: FolderLedger, port: FolderPort, owned: Owned): LedgerPort {
  const record = async (file: OwnedFile) => {
    await ledger.putOwned(file);
    owned.set(file.path, file);
  };
  const settle = async (path: string, text: string) => {
    const file = owned.get(path);
    if (file === undefined || file.text !== text || file.next !== null)
      await record(ownedOf(path, text));
  };
  return {
    owned,
    unchanged: settle,
    settle,
    list: () => port.list(),
    read: (path) => port.read(path),
    write: async (path, text) => {
      const before = owned.get(path);
      await record({ ...(before ?? { ...ownedOf(path, text), text: null }), next: text });
      await port.write(path, text);
      await record(ownedOf(path, text));
    },
    remove: async (path) => {
      await port.remove(path);
      await ledger.dropOwned([path]);
      owned.delete(path);
    },
  };
}
