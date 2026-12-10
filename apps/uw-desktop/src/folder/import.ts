import type { DesktopStore } from '../store/owned-files.ts';
import type { EditDeps } from './edits.ts';
import {
  changeOf,
  draft,
  edit,
  keep,
  putBack,
  refused,
  sameText,
  saveChange,
  shownBase,
  words,
  type Imported,
  type Step,
} from './import-step.ts';
import { isTombstone, ledgerPort, ownedFiles, ownsText } from './ledger.ts';
import { parseFile, renderFile, type ParsedFile } from './markdown.ts';
import type { FolderPort } from './port.ts';
import { folderPages, inSensitiveArea, pathOf, type FolderPages, type PageFile } from './view.ts';

export type { Imported } from './import-step.ts';

type Found = {
  readonly pages: FolderPages;
  readonly at: PageFile | null;
  readonly text: string;
  readonly parsed: ParsedFile;
};

async function readOf(step: Step, path: string): Promise<string | null | undefined> {
  try {
    return await step.port.read(path);
  } catch {
    return undefined;
  }
}

async function moved(step: Step, path: string, own: PageFile, at: PageFile | null) {
  const home = pathOf(own);
  if ((await readOf(step, home)) === null) await step.port.write(home, renderFile(own));
  if (at === null) await step.port.remove(path);
  else await step.port.write(path, renderFile(at));
  step.done.notes.push(words.moved(path));
}

async function keepStray(step: Step, path: string, own: PageFile, note: string) {
  keep(step, path, note);
  const home = pathOf(own);
  if ((await readOf(step, home)) === null) await putBack(step, home, own, words.deleted(home));
}

async function renamed(step: Step, path: string, own: PageFile, parsed: ParsedFile) {
  const home = pathOf(own);
  const change = changeOf(parsed, own);
  if (own.entry?.state === 'held') return keepStray(step, path, own, words.held(path));
  const saved = await saveChange(step, own, change, shownBase(own));
  if (saved === 'retry') return void step.done.retry.push(path);
  if (refused(step, path, saved)) {
    return putBack(step, home, own, words.deleted(home));
  }
  step.done.queued += 1;
  await step.port.write(home, renderFile({ ...own, ...change }));
  await step.port.remove(path);
  step.done.notes.push(words.renamed(path, home));
}

async function copied(step: Step, path: string, own: PageFile, parsed: ParsedFile) {
  const before = step.done.queued;
  await draft(step, path, { ...parsed, uwId: null, uwVersion: null });
  if (step.done.queued > before) step.done.notes.push(words.copied(path, pathOf(own)));
}

async function stray(step: Step, path: string, own: PageFile, found: Found) {
  const { at, parsed } = found;
  const home = pathOf(own);
  if (sameText(changeOf(parsed, own), own)) return moved(step, path, own, at);
  if (at !== null) return keep(step, path, words.other(path));
  if ((await readOf(step, home)) !== null) return copied(step, path, own, parsed);
  if (parsed.uwVersion !== own.version) return keepStray(step, path, own, words.older(path, home));
  return renamed(step, path, own, parsed);
}

async function readable(step: Step, path: string, found: Found): Promise<void> {
  const { pages, at, text, parsed } = found;
  const own = parsed.uwId === null ? null : (pages.byId.get(parsed.uwId) ?? null);
  if (own !== null && pathOf(own) !== path) return stray(step, path, own, found);
  const file = own ?? at;
  if (file !== null) return edit(step, path, file, parsed, text);
  if (parsed.uwId === null) return draft(step, path, parsed);
  if (step.port.owned.has(path)) return void step.done.unpulled.push(path);
  return keep(step, path, words.gone(path));
}

async function present(step: Step, path: string, text: string): Promise<void> {
  const owned = step.port.owned.get(path);
  if (isTombstone(owned)) return;
  if (ownsText(owned, text)) return step.port.settle(path, text);
  const pages = await folderPages(step.store);
  const at = pages.byPath.get(path) ?? null;
  const parsed = parseFile(text);
  if (parsed === null) return keep(step, path, words.unread(path));
  return readable(step, path, { pages, at, text, parsed });
}

async function absent(step: Step, path: string): Promise<void> {
  const text = await readOf(step, path);
  if (text === undefined) return keep(step, path, words.unreadable(path));
  if (text !== null) return present(step, path, text);
  const at = (await folderPages(step.store)).byPath.get(path) ?? null;
  if (at !== null) await putBack(step, path, at, words.deleted(path));
}

export async function importFolder(
  store: DesktopStore,
  folder: FolderPort,
  paths: readonly string[],
  deps: EditDeps,
): Promise<Imported> {
  const done: Imported = { queued: 0, retry: [], kept: [], unpulled: [], notes: [] };
  const port = ledgerPort(store, folder, await ownedFiles(store));
  const step: Step = { store, port, deps, done };
  const missing: string[] = [];
  for (const path of paths.filter((each) => !inSensitiveArea(each))) {
    const text = await readOf(step, path);
    if (text === undefined) keep(step, path, words.unreadable(path));
    else if (text === null) missing.push(path);
    else await present(step, path, text);
  }
  for (const path of missing) await absent(step, path);
  return done;
}
