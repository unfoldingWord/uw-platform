import { and, eq, ne, sql } from 'drizzle-orm';
import type { ErrorReason, EvidenceLedgerFrontmatter } from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { harnessItems, harnesses, pages } from '@uw/db/schema';
import { readFilter } from './reads.ts';

export const LEDGER = 'evidence_ledger';
export const LEDGER_SUBJECT_INDEX = 'pages_ledger_subject_live';

type Subject = EvidenceLedgerFrontmatter['subject'];

export type SubjectRefusal = {
  readonly ok: false;
  readonly reason: ErrorReason;
  readonly detail: Readonly<Record<string, string>>;
};

export type SubjectCheck = {
  readonly actor: Principal;
  readonly area: string | null;
  readonly at: Date;
};

const notFound: SubjectRefusal = { ok: false, reason: 'ledger_subject_not_found', detail: {} };

function usable(check: SubjectCheck, area: string | undefined): boolean {
  if (area === undefined || area !== check.area) return false;
  return can(check.actor, 'write', { kind: 'area', area }, check.at);
}

async function itemArea(db: Executor, itemId: string): Promise<string | undefined> {
  const [row] = await db
    .select({ jdArea: harnesses.jdArea })
    .from(harnessItems)
    .innerJoin(harnesses, eq(harnesses.id, harnessItems.harnessId))
    .where(eq(harnessItems.id, itemId));
  return row?.jdArea;
}

async function pageArea(db: Executor, pageId: string): Promise<string | undefined> {
  const [row] = await db
    .select({ jdArea: pages.jdArea })
    .from(pages)
    .where(and(eq(pages.id, pageId), ne(pages.status, 'retired'), ne(pages.type, LEDGER)));
  return row?.jdArea;
}

export async function subjectRefusal(
  db: Executor,
  subject: Subject,
  check: SubjectCheck,
): Promise<SubjectRefusal | null> {
  if (subject.item !== null && !usable(check, await itemArea(db, subject.item))) return notFound;
  if (subject.page !== null && !usable(check, await pageArea(db, subject.page))) return notFound;
  return null;
}

export function sameSubject(a: Subject, b: Subject): boolean {
  return a.item === b.item && a.page === b.page;
}

async function competitor(db: Executor, item: string, pageId: string | undefined) {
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

async function readableLedger(db: Executor, id: string, check: SubjectCheck): Promise<boolean> {
  const readable = readFilter(check.actor, check.at, 'platform');
  if (readable === null) return false;
  const [row] = await db
    .select({ id: pages.id })
    .from(pages)
    .where(and(eq(pages.id, id), readable));
  return row !== undefined;
}

export async function takenRefusal(
  db: Executor,
  subject: Subject,
  pageId: string | undefined,
  check: SubjectCheck,
): Promise<SubjectRefusal | null> {
  if (subject.item === null) return null;
  const taken = await competitor(db, subject.item, pageId);
  if (taken === null) return null;
  const named = await readableLedger(db, taken, check);
  return { ok: false, reason: 'ledger_subject_taken', detail: named ? { pageId: taken } : {} };
}
