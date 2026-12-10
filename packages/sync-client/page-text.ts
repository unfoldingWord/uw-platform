import { updatePageCommandSchema, type OutboxEntry, type SyncPage } from '@uw/contracts';
import { byRecordedAt, type ReplicaStore } from './store.ts';

type ShownBase = {
  readonly version: number;
  readonly title: string;
  readonly bodyMd: string;
};

export type PageNow = {
  readonly title: string;
  readonly bodyMd: string;
  readonly base: ShownBase;
  readonly waiting: boolean;
  readonly held: boolean;
};

const UNSENT: ReadonlySet<string> = new Set(['waiting', 'sending']);

function editedPage(entry: OutboxEntry): string | null {
  if (entry.command !== 'update_page') return null;
  const pageId = new Map(Object.entries(entry.body)).get('pageId');
  return typeof pageId === 'string' ? pageId : null;
}

export function latestEdit(entries: readonly OutboxEntry[], pageId: string): OutboxEntry | null {
  const edits = entries.filter(
    (entry) => entry.state !== 'discarded' && editedPage(entry) === pageId,
  );
  return [...edits].sort(byRecordedAt).at(-1) ?? null;
}

function isUnsent(entry: OutboxEntry): boolean {
  return UNSENT.has(entry.state);
}

export function sentVersion(entry: OutboxEntry, row: SyncPage): number | null {
  if (entry.state !== 'sent' || entry.base.kind !== 'page_edit') return null;
  return entry.base.version >= row.version ? entry.base.version + 1 : null;
}

function nowOf(row: SyncPage, entry: OutboxEntry | null): PageNow {
  const base = { version: row.version, title: row.title, bodyMd: row.bodyMd };
  const plain = { title: row.title, bodyMd: row.bodyMd, base, waiting: false, held: false };
  const body = updatePageCommandSchema.safeParse(entry?.body);
  if (entry === null || !body.success) return plain;
  const { title, bodyMd } = body.data;
  if (entry.state === 'held') return { ...plain, title, bodyMd, held: true };
  if (isUnsent(entry))
    return { ...plain, title, bodyMd, base: { ...base, title, bodyMd }, waiting: true };
  const version = sentVersion(entry, row);
  if (version === null) return plain;
  return { ...plain, title, bodyMd, base: { version, title, bodyMd } };
}

export async function pageNow(store: ReplicaStore, row: SyncPage): Promise<PageNow> {
  return nowOf(row, latestEdit(await store.listOutbox(), row.id));
}
