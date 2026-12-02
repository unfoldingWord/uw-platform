import { and, eq, inArray } from 'drizzle-orm';
import {
  citedRecord,
  evidenceLedgerFrontmatterSchema,
  type EvidenceLedgerFrontmatter,
  type LedgerEntry,
} from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { harnessItems, harnesses, pages } from '@uw/db/schema';
import { LEDGER } from './ledger-subject.ts';
import { readFilter } from './reads.ts';

export type LedgerRecord =
  | { readonly kind: 'page'; readonly id: string; readonly title: string }
  | {
      readonly kind: 'item';
      readonly id: string;
      readonly harnessId: string;
      readonly title: string;
    }
  | { readonly kind: 'requester' }
  | { readonly kind: 'unreadable' };

export type LedgerViewEntry = {
  readonly id: string;
  readonly statement: string;
  readonly label: LedgerEntry['label'];
  readonly source: LedgerRecord;
  readonly confirmedBy: string | null;
  readonly asOf: string;
};

export type LedgerView = {
  readonly subject: { readonly item: LedgerRecord | null; readonly page: LedgerRecord | null };
  readonly entries: readonly LedgerViewEntry[];
};

type Reader = { readonly actor: Principal; readonly at: Date };
type Found = ReadonlyMap<string, LedgerRecord>;

async function readablePages(db: Executor, reader: Reader, ids: string[]): Promise<Found> {
  const readable = readFilter(reader.actor, reader.at, 'platform');
  if (ids.length === 0 || readable === null) return new Map();
  const rows = await db
    .select({ id: pages.id, title: pages.title })
    .from(pages)
    .where(and(inArray(pages.id, ids), readable));
  return new Map(rows.map((row) => [row.id, { kind: 'page', ...row }]));
}

async function readableItems(db: Executor, reader: Reader, ids: string[]): Promise<Found> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({
      id: harnessItems.id,
      harnessId: harnessItems.harnessId,
      title: harnessItems.title,
      jdArea: harnesses.jdArea,
    })
    .from(harnessItems)
    .innerJoin(harnesses, eq(harnesses.id, harnessItems.harnessId))
    .where(inArray(harnessItems.id, ids));
  const shown = rows.filter((row) =>
    can(reader.actor, 'read', { kind: 'area', area: row.jdArea }, reader.at),
  );
  return new Map(
    shown.map(({ id, harnessId, title }) => [id, { kind: 'item', id, harnessId, title }]),
  );
}

function citedIds(ledger: EvidenceLedgerFrontmatter, kind: 'page' | 'item'): string[] {
  const subject = kind === 'page' ? ledger.subject.page : ledger.subject.item;
  const cited = ledger.entries.flatMap((entry) => {
    const record = citedRecord(entry.source);
    return record.kind === kind ? [record.id] : [];
  });
  return [...new Set(subject === null ? cited : [subject, ...cited])];
}

function recordOf(found: Found, id: string | null): LedgerRecord | null {
  if (id === null) return null;
  return found.get(id) ?? { kind: 'unreadable' };
}

function sourceOf(found: { page: Found; item: Found }, source: string): LedgerRecord {
  const record = citedRecord(source);
  if (record.kind === 'requester') return { kind: 'requester' };
  return found[record.kind].get(record.id) ?? { kind: 'unreadable' };
}

export async function ledgerView(
  db: Executor,
  reader: Reader,
  page: { readonly type: string; readonly frontmatter: unknown },
): Promise<LedgerView | null> {
  if (page.type !== LEDGER) return null;
  const parsed = evidenceLedgerFrontmatterSchema.safeParse(page.frontmatter);
  if (!parsed.success) return null;
  const ledger = parsed.data;
  const found = {
    page: await readablePages(db, reader, citedIds(ledger, 'page')),
    item: await readableItems(db, reader, citedIds(ledger, 'item')),
  };
  return {
    subject: {
      item: recordOf(found.item, ledger.subject.item),
      page: recordOf(found.page, ledger.subject.page),
    },
    entries: ledger.entries.map((entry) => ({
      id: entry.id,
      statement: entry.statement,
      label: entry.label,
      source: sourceOf(found, entry.source),
      confirmedBy: entry.confirmed_by,
      asOf: entry.as_of,
    })),
  };
}
