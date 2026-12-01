import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import {
  citedRecord,
  evidenceLedgerFrontmatterSchema,
  type ErrorReason,
  type EvidenceLedgerFrontmatter,
  type LedgerEntry,
} from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { harnessItems, harnesses, pages } from '@uw/db/schema';

const LEDGER = 'evidence_ledger';

type LedgerContent = {
  readonly type: string;
  readonly frontmatter: Readonly<Record<string, unknown>>;
  readonly pageId?: string;
};

type LedgerRefusal = {
  readonly ok: false;
  readonly reason: ErrorReason;
  readonly detail: Readonly<Record<string, string | readonly string[]>>;
};

function refusal(reason: ErrorReason, entries: readonly LedgerEntry[]): LedgerRefusal {
  return { ok: false, reason, detail: { entries: entries.map((entry) => entry.id) } };
}

function readableArea(actor: Principal, at: Date) {
  return (row: { readonly id: string; readonly jdArea: string }) =>
    can(actor, 'read', { kind: 'area', area: row.jdArea }, at) ? [row.id] : [];
}

async function readablePages(db: Executor, actor: Principal, ids: string[], at: Date) {
  if (ids.length === 0) return new Set<string>();
  const rows = await db
    .select({ id: pages.id, jdArea: pages.jdArea })
    .from(pages)
    .where(and(inArray(pages.id, ids), ne(pages.status, 'retired')));
  return new Set(rows.flatMap(readableArea(actor, at)));
}

async function readableItems(db: Executor, actor: Principal, ids: string[], at: Date) {
  if (ids.length === 0) return new Set<string>();
  const rows = await db
    .select({ id: harnessItems.id, jdArea: harnesses.jdArea })
    .from(harnessItems)
    .innerJoin(harnesses, eq(harnesses.id, harnessItems.harnessId))
    .where(inArray(harnessItems.id, ids));
  return new Set(rows.flatMap(readableArea(actor, at)));
}

async function unreadableSources(
  db: Executor,
  actor: Principal,
  observed: readonly LedgerEntry[],
  at: Date,
): Promise<readonly LedgerEntry[]> {
  const cited = observed.map((entry) => ({ entry, record: citedRecord(entry.source) }));
  const idsOf = (kind: 'page' | 'item') =>
    cited.flatMap(({ record }) => (record.kind === kind ? [record.id] : []));
  const readable = new Set([
    ...(await readablePages(db, actor, idsOf('page'), at)),
    ...(await readableItems(db, actor, idsOf('item'), at)),
  ]);
  return cited
    .filter(({ record }) => record.id === null || !readable.has(record.id))
    .map(({ entry }) => entry);
}

async function storedEntries(db: Executor, pageId: string | undefined) {
  if (pageId === undefined) return [];
  const [row] = await db
    .select({ frontmatter: pages.frontmatter })
    .from(pages)
    .where(and(eq(pages.id, pageId), eq(pages.type, LEDGER)));
  const parsed = evidenceLedgerFrontmatterSchema.safeParse(row?.frontmatter);
  return parsed.success ? parsed.data.entries : [];
}

const sameEntry = (a: LedgerEntry, b: LedgerEntry) =>
  a.id === b.id &&
  a.label === b.label &&
  a.statement === b.statement &&
  a.source === b.source &&
  a.confirmed_by === b.confirmed_by &&
  a.as_of === b.as_of;

async function unpermittedConfirmations(
  db: Executor,
  actor: Principal,
  confirmed: readonly LedgerEntry[],
  pageId: string | undefined,
): Promise<readonly LedgerEntry[]> {
  const stored = await storedEntries(db, pageId);
  const kept = (entry: LedgerEntry) => stored.some((earlier) => sameEntry(earlier, entry));
  const own = (entry: LedgerEntry) =>
    actor.kind === 'person' && entry.confirmed_by === actor.identity;
  return confirmed.filter((entry) => !kept(entry) && !own(entry));
}

async function takenBy(
  db: Executor,
  ledger: EvidenceLedgerFrontmatter,
  pageId: string | undefined,
): Promise<string | null> {
  const item = ledger.subject.item;
  if (item === null) return null;
  const [row] = await db
    .select({ id: pages.id })
    .from(pages)
    .where(
      and(
        eq(pages.type, LEDGER),
        ne(pages.status, 'retired'),
        sql`${pages.frontmatter} -> 'subject' ->> 'item' = ${item}`,
        pageId === undefined ? undefined : ne(pages.id, pageId),
      ),
    )
    .limit(1);
  return row?.id ?? null;
}

export async function ledgerRefusal(
  db: Executor,
  actor: Principal,
  content: LedgerContent,
  at: Date,
): Promise<LedgerRefusal | null> {
  if (content.type !== LEDGER) return null;
  const parsed = evidenceLedgerFrontmatterSchema.safeParse(content.frontmatter);
  if (!parsed.success) return { ok: false, reason: 'invalid_frontmatter', detail: {} };
  const { entries } = parsed.data;
  const confirmed = entries.filter((entry) => entry.label === 'confirmed');
  const unnamed = confirmed.filter((entry) => entry.confirmed_by === null);
  if (unnamed.length > 0) return refusal('ledger_confirmer_missing', unnamed);
  const unpermitted = await unpermittedConfirmations(db, actor, confirmed, content.pageId);
  if (unpermitted.length > 0) return refusal('ledger_confirmation_not_permitted', unpermitted);
  const observed = entries.filter((entry) => entry.label === 'observed');
  const uncited = await unreadableSources(db, actor, observed, at);
  if (uncited.length > 0) return refusal('ledger_source_not_found', uncited);
  const taken = await takenBy(db, parsed.data, content.pageId);
  return taken === null
    ? null
    : { ok: false, reason: 'ledger_subject_taken', detail: { pageId: taken } };
}
