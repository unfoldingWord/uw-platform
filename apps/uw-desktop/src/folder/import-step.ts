import { changeableHere } from '@uw/offline-ui/offline-eligible';
import { mayHaveReachedServer } from '@uw/sync-client/outbox';
import type { ReplicaStore } from '@uw/sync-client/store';
import {
  categoryIn,
  queueDraft,
  queueEdit,
  replaceEntry,
  validSlug,
  type Change,
  type EditDeps,
  type Saved,
} from './edits.ts';
import { queueAfter } from './follow-up.ts';
import { baseOf, type Base, type LedgerPort } from './ledger.ts';
import { renderFile, sameTop, type FileView, type ParsedFile } from './markdown.ts';
import { areaOfPath, type PageFile } from './view.ts';

export type Imported = {
  queued: number;
  retry: string[];
  kept: string[];
  unpulled: string[];
  notes: string[];
};

export type Step = {
  readonly store: ReplicaStore;
  readonly port: LedgerPort;
  readonly deps: EditDeps;
  readonly done: Imported;
};

const KEPT = 'Your text stays in the file, and the app leaves the file alone until you change it.';

export const words = {
  deleted: (path: string) =>
    `${path} was deleted. Pages are not deleted from the folder, so it was put back.`,
  moved: (path: string) =>
    `${path} is a page moved or renamed in the folder. Pages keep their place, so it was put back.`,
  renamed: (path: string, home: string) =>
    `${path} is a page renamed in the folder. Pages keep their place, so your change was saved in ${home}.`,
  copied: (path: string, home: string) =>
    `${path} is a copy of ${home}, so it was sent as a new page.`,
  older: (path: string, home: string) =>
    `${path} holds an older copy of ${home}, so it was not sent. ${KEPT}`,
  other: (path: string) => `${path} holds the id of another page, so it was not sent. ${KEPT}`,
  gone: (path: string) =>
    `${path} is a page this computer no longer keeps, so it was not sent. ${KEPT}`,
  top: (path: string) =>
    `Only the title and the text of ${path} are saved from the folder. The rest of its top was put back.`,
  unsaved: (path: string) => `${path} could not be saved. Check that it has a title. ${KEPT}`,
  held: (path: string) =>
    `${path} has a change waiting for your review under Reconnect, so this edit was not sent yet. Your text stays in the file, and it goes to review too once that change is settled.`,
  elsewhere: (path: string) =>
    `${path} cannot be changed on this computer, so it was not sent. ${KEPT}`,
  unknown: (path: string) =>
    `${path} was not sent. The app has no record of writing this file, so it cannot tell what you changed. ${KEPT}`,
  unread: (path: string) => `${path} was not sent. Its frontmatter could not be read. ${KEPT}`,
  unreadable: (path: string) =>
    `${path} could not be read. Files must be plain text under 2 MB. The app leaves it alone.`,
  area: (path: string, area: string) =>
    `${path} was not sent. Pages cannot be added to ${area} from this computer.`,
  slug: (path: string) =>
    `${path} was not sent. Name a new page file with lowercase letters, digits and hyphens, like trip-report.md.`,
  category: (path: string, area: string) =>
    `${path} was not sent. A new page needs a jd_category of ${area} in its frontmatter, like jd_category: "${area.charAt(0)}2".`,
};

export function keep(step: Step, path: string, note: string): void {
  step.done.kept.push(path);
  step.done.notes.push(note);
}

export async function putBack(step: Step, path: string, file: FileView, note: string) {
  await step.port.write(path, renderFile(file));
  step.done.notes.push(note);
}

async function tidy(step: Step, path: string, file: FileView, parsed: ParsedFile, text: string) {
  if (!sameTop(parsed, file)) step.done.notes.push(words.top(path));
  const canonical = renderFile(file);
  if (text !== canonical) await step.port.write(path, canonical);
  else await step.port.settle(path, text);
}

export function changeOf(parsed: ParsedFile, file: FileView): Change {
  return { title: parsed.title ?? file.title, bodyMd: parsed.bodyMd };
}

export function sameText(change: Change, file: FileView): boolean {
  return change.title === file.title && change.bodyMd === file.bodyMd;
}

export function shownBase(file: PageFile): Base | null {
  if (file.version === null) return null;
  return { version: file.version, title: file.title, bodyMd: file.bodyMd };
}

export async function saveChange(
  step: Step,
  file: PageFile,
  change: Change,
  base: Base | null,
): Promise<Saved> {
  if (file.entry?.state === 'sending') return 'retry';
  if (file.entry !== null && mayHaveReachedServer(file.entry)) {
    return queueAfter(step.store, file.entry, change, step.deps);
  }
  if (file.entry !== null) return replaceEntry(step.store, file.entry, change);
  if (base === null) return 'invalid';
  return queueEdit(step.store, file.id, { change, base }, step.deps);
}

export function refused(step: Step, path: string, saved: Saved): boolean {
  if (saved === 'queued') return false;
  if (saved === 'retry') step.done.retry.push(path);
  else keep(step, path, saved === 'invalid' ? words.unsaved(path) : words.elsewhere(path));
  return true;
}

export async function edit(
  step: Step,
  path: string,
  file: PageFile,
  parsed: ParsedFile,
  text: string,
) {
  const change = changeOf(parsed, file);
  if (sameText(change, file)) return tidy(step, path, file, parsed, text);
  if (file.entry?.state === 'held') return keep(step, path, words.held(path));
  const base = file.entry === null ? baseOf(step.port.owned.get(path), file.id) : null;
  if (file.entry === null && base === null) return keep(step, path, words.unknown(path));
  if (refused(step, path, await saveChange(step, file, change, base))) return;
  step.done.queued += 1;
  return tidy(
    step,
    path,
    { ...file, ...change, version: base?.version ?? file.version },
    parsed,
    text,
  );
}

async function draftProblem(step: Step, path: string, parsed: ParsedFile) {
  const area = areaOfPath(path);
  const held = (await step.store.getMeta())?.held ?? [];
  if (!changeableHere(held, area)) return words.area(path, area);
  if (!validSlug(path.slice(area.length + 1, -'.md'.length))) return words.slug(path);
  if (categoryIn(area, parsed.fields.get('jd_category')) === null) {
    return words.category(path, area);
  }
  return null;
}

export async function draft(step: Step, path: string, parsed: ParsedFile): Promise<void> {
  const problem = await draftProblem(step, path, parsed);
  if (problem !== null) return keep(step, path, problem);
  const area = areaOfPath(path);
  const slug = path.slice(area.length + 1, -'.md'.length);
  const category = categoryIn(area, parsed.fields.get('jd_category')) ?? '';
  const change = { title: parsed.title ?? slug, bodyMd: parsed.bodyMd };
  const draftOf = { area, slug, category, change };
  const { saved, pageId } = await queueDraft(step.store, draftOf, step.deps);
  if (saved !== 'queued') return keep(step, path, words.area(path, area));
  step.done.queued += 1;
  const view = { id: pageId, version: null, frontmatter: { jd_category: category }, ...change };
  await step.port.write(path, renderFile(view));
}
