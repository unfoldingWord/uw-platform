import {
  citedRecord,
  evidenceLedgerFrontmatterSchema,
  type LedgerEntry,
  type LedgerHold,
} from '@uw/contracts';
import type { PageFacts } from '../ports.ts';

export type LedgerDiscrepancy = { readonly entry: string; readonly hold: LedgerHold };

export type ItemAccess = 'readable' | 'unreadable';

export type LedgerRecords = {
  readonly pages: ReadonlyMap<string, PageFacts>;
  readonly items: ReadonlyMap<string, ItemAccess>;
  readonly readable: (page: PageFacts) => boolean;
};

export type CitedRecords = { readonly pages: readonly string[]; readonly items: readonly string[] };

export function ledgerEntries(
  frontmatter: Readonly<Record<string, unknown>>,
): readonly LedgerEntry[] | null {
  const parsed = evidenceLedgerFrontmatterSchema.safeParse(frontmatter);
  return parsed.success ? parsed.data.entries : null;
}

export function citedRecords(frontmatter: Readonly<Record<string, unknown>>): CitedRecords {
  const pages = new Set<string>();
  const items = new Set<string>();
  for (const entry of ledgerEntries(frontmatter) ?? []) {
    const record = citedRecord(entry.source);
    if (record.kind === 'page') pages.add(record.id);
    if (record.kind === 'item') items.add(record.id);
  }
  return { pages: [...pages], items: [...items] };
}

function pageHold(page: PageFacts | undefined, records: LedgerRecords): LedgerHold | null {
  if (page === undefined) return 'cited_page_missing';
  if (page.status === 'retired') return 'cited_page_retired';
  return records.readable(page) ? null : 'cited_page_unreadable';
}

function itemHold(access: ItemAccess | undefined): LedgerHold | null {
  if (access === undefined) return 'cited_item_missing';
  return access === 'readable' ? null : 'cited_item_unreadable';
}

function entryHold(entry: LedgerEntry, records: LedgerRecords): LedgerHold | null {
  const record = citedRecord(entry.source);
  if (record.kind === 'page') return pageHold(records.pages.get(record.id), records);
  if (record.kind === 'item') return itemHold(records.items.get(record.id));
  return null;
}

export function reconcileLedger(
  frontmatter: Readonly<Record<string, unknown>>,
  records: LedgerRecords,
): readonly LedgerDiscrepancy[] {
  return (ledgerEntries(frontmatter) ?? []).flatMap((entry) => {
    const hold = entryHold(entry, records);
    return hold === null ? [] : [{ entry: entry.id, hold }];
  });
}
