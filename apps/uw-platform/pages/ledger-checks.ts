import { and, eq, inArray, ne } from 'drizzle-orm';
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
import {
  LEDGER,
  sameSubject,
  subjectRefusal,
  takenRefusal,
  type SubjectCheck,
} from './ledger-subject.ts';

type LedgerContent = {
  readonly type: string;
  readonly frontmatter: Readonly<Record<string, unknown>>;
  readonly pageId?: string;
  readonly jdArea?: string;
};

type StoredLedger = {
  readonly jdArea: string | null;
  readonly ledger: EvidenceLedgerFrontmatter | null;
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
  const readable = {
    page: await readablePages(db, actor, idsOf('page'), at),
    item: await readableItems(db, actor, idsOf('item'), at),
    requester: new Set<string>(),
  };
  return cited
    .filter(({ record }) => record.id === null || !readable[record.kind].has(record.id))
    .map(({ entry }) => entry);
}

async function storedLedger(db: Executor, pageId: string | undefined): Promise<StoredLedger> {
  if (pageId === undefined) return { jdArea: null, ledger: null };
  const [row] = await db
    .select({ jdArea: pages.jdArea, frontmatter: pages.frontmatter })
    .from(pages)
    .where(and(eq(pages.id, pageId), eq(pages.type, LEDGER)));
  const parsed = evidenceLedgerFrontmatterSchema.safeParse(row?.frontmatter);
  return { jdArea: row?.jdArea ?? null, ledger: parsed.success ? parsed.data : null };
}

const sameEntry = (a: LedgerEntry, b: LedgerEntry) =>
  a.id === b.id &&
  a.label === b.label &&
  a.statement === b.statement &&
  a.source === b.source &&
  a.confirmed_by === b.confirmed_by &&
  a.as_of === b.as_of;

function unpermittedConfirmations(
  actor: Principal,
  confirmed: readonly LedgerEntry[],
  stored: readonly LedgerEntry[],
): readonly LedgerEntry[] {
  const kept = (entry: LedgerEntry) => stored.some((earlier) => sameEntry(earlier, entry));
  const own = (entry: LedgerEntry) =>
    actor.kind === 'person' && entry.confirmed_by === actor.identity;
  return confirmed.filter((entry) => !kept(entry) && !own(entry));
}

function fixedRefusal(
  ledger: EvidenceLedgerFrontmatter,
  stored: EvidenceLedgerFrontmatter | null,
): LedgerRefusal | null {
  if (stored === null || sameSubject(stored.subject, ledger.subject)) return null;
  const confirmed = stored.entries.filter((entry) => entry.label === 'confirmed');
  return confirmed.length === 0 ? null : refusal('ledger_subject_fixed', confirmed);
}

function entriesRefusal(
  actor: Principal,
  entries: readonly LedgerEntry[],
  stored: readonly LedgerEntry[],
): LedgerRefusal | null {
  const confirmed = entries.filter((entry) => entry.label === 'confirmed');
  const unnamed = confirmed.filter((entry) => entry.confirmed_by === null);
  if (unnamed.length > 0) return refusal('ledger_confirmer_missing', unnamed);
  const unpermitted = unpermittedConfirmations(actor, confirmed, stored);
  return unpermitted.length > 0 ? refusal('ledger_confirmation_not_permitted', unpermitted) : null;
}

async function citationRefusal(
  db: Executor,
  actor: Principal,
  entries: readonly LedgerEntry[],
  at: Date,
): Promise<LedgerRefusal | null> {
  const observed = entries.filter((entry) => entry.label === 'observed');
  const uncited = await unreadableSources(db, actor, observed, at);
  return uncited.length > 0 ? refusal('ledger_source_not_found', uncited) : null;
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
  const ledger = parsed.data;
  const stored = await storedLedger(db, content.pageId);
  const check: SubjectCheck = { actor, area: content.jdArea ?? stored.jdArea, at };
  return (
    fixedRefusal(ledger, stored.ledger) ??
    (await subjectRefusal(db, ledger.subject, check)) ??
    entriesRefusal(actor, ledger.entries, stored.ledger?.entries ?? []) ??
    (await citationRefusal(db, actor, ledger.entries, at)) ??
    (await takenRefusal(db, ledger.subject, content.pageId, check))
  );
}
