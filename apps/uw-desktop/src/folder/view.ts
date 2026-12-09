import {
  createPageCommandSchema,
  updatePageCommandSchema,
  type JdArea,
  type OutboxEntry,
  type SyncPage,
} from '@uw/contracts';
import { heldAreas } from '@uw/offline-ui/offline-eligible';
import { byRecordedAt, type ReplicaStore } from '@uw/sync-client/store';
import type { FileView } from './markdown.ts';

export type PageFile = FileView & {
  readonly area: JdArea;
  readonly slug: string;
  readonly entry: OutboxEntry | null;
};

export type FolderPages = {
  readonly byId: ReadonlyMap<string, PageFile>;
  readonly byPath: ReadonlyMap<string, PageFile>;
};

const SENSITIVE_AREAS: ReadonlySet<string> = new Set(['60-69', '70-79']);
const UNSENT: ReadonlySet<string> = new Set(['waiting', 'sending', 'held']);
const PAGE_COMMANDS: ReadonlySet<string> = new Set(['update_page', 'create_page']);

export function pathOf(file: { readonly area: string; readonly slug: string }): string {
  return `${file.area}/${file.slug}.md`;
}

export function areaOfPath(path: string): string {
  return path.split('/')[0] ?? '';
}

export function inSensitiveArea(path: string): boolean {
  return SENSITIVE_AREAS.has(areaOfPath(path));
}

function isUnsent(entry: OutboxEntry): boolean {
  return UNSENT.has(entry.state);
}

function pageIdOf(entry: OutboxEntry): string | null {
  const value = new Map(Object.entries(entry.body)).get('pageId');
  return PAGE_COMMANDS.has(entry.command) && typeof value === 'string' ? value : null;
}

function latestEntries(entries: readonly OutboxEntry[]): Map<string, OutboxEntry> {
  const latest = new Map<string, OutboxEntry>();
  for (const entry of [...entries].sort(byRecordedAt)) {
    const pageId = pageIdOf(entry);
    if (pageId !== null) latest.set(pageId, entry);
  }
  return latest;
}

function rowFile(row: SyncPage, entry: OutboxEntry | null): PageFile {
  return { ...row, area: row.jdArea, entry: entry !== null && isUnsent(entry) ? entry : null };
}

function overlays(row: SyncPage, entry: OutboxEntry): boolean {
  if (isUnsent(entry)) return true;
  return (
    entry.state === 'sent' && entry.base.kind === 'page_edit' && entry.base.version === row.version
  );
}

function pageFile(row: SyncPage, entry: OutboxEntry | undefined): PageFile {
  if (entry === undefined || !overlays(row, entry)) return rowFile(row, entry ?? null);
  const body = updatePageCommandSchema.safeParse(entry.body);
  if (!body.success) return rowFile(row, entry);
  const version = entry.base.kind === 'page_edit' ? entry.base.version : row.version;
  const { title, bodyMd } = body.data;
  return { ...rowFile(row, entry), version, title, bodyMd };
}

function draftFile(entry: OutboxEntry, held: ReadonlySet<string>): PageFile | null {
  const body = createPageCommandSchema.safeParse(entry.body);
  if (!body.success || !isUnsent(entry) || !held.has(body.data.jdArea)) return null;
  const { pageId, jdArea, slug, title, frontmatter, bodyMd } = body.data;
  return { id: pageId, area: jdArea, slug, version: null, title, frontmatter, bodyMd, entry };
}

function kept(file: PageFile | null): file is PageFile {
  return file !== null && !SENSITIVE_AREAS.has(file.area);
}

export async function folderPages(store: ReplicaStore): Promise<FolderPages> {
  const latest = latestEntries(await store.listOutbox());
  const rows = (await store.listRows('pages')).filter((row) => row.collectionId === null);
  const files: (PageFile | null)[] = rows.map((row) => pageFile(row, latest.get(row.id)));
  const known = new Set(rows.map((row) => row.id));
  const held = heldAreas((await store.getMeta())?.held ?? []);
  for (const [pageId, entry] of latest) {
    if (!known.has(pageId)) files.push(draftFile(entry, held));
  }
  const shown = files.filter(kept);
  return {
    byId: new Map(shown.map((file) => [file.id, file])),
    byPath: new Map(shown.map((file) => [pathOf(file), file])),
  };
}
