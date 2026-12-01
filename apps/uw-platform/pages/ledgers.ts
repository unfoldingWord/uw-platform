import { and, asc, eq, ne, sql } from 'drizzle-orm';
import { evidenceLedgerFrontmatterSchema, type RenderChannel } from '@uw/contracts';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { pages } from '@uw/db/schema';
import { readFilter, summaryColumns, summarySchema, type PageSummary } from './reads.ts';

type ContextEntry = {
  readonly id: string;
  readonly statement: string;
  readonly label: 'observed' | 'confirmed' | 'inferred' | 'assumed' | 'unknown';
  readonly source: string;
  readonly confirmedBy: string | null;
  readonly asOf: string;
};

export type ContextLedger = { readonly page: PageSummary; readonly entries: ContextEntry[] };

type LedgerScope = { readonly itemId: string; readonly channel?: RenderChannel };

export async function itemLedger(
  db: Executor,
  actor: Principal,
  scope: LedgerScope,
  at: Date,
): Promise<ContextLedger | null> {
  const readable = readFilter(actor, at, scope.channel ?? 'platform');
  if (readable === null) return null;
  const [row] = await db
    .select({ ...summaryColumns, frontmatter: pages.frontmatter })
    .from(pages)
    .where(
      and(
        eq(pages.type, 'evidence_ledger'),
        ne(pages.status, 'retired'),
        sql`${pages.frontmatter} -> 'subject' ->> 'item' = ${scope.itemId}`,
        readable,
      ),
    )
    .orderBy(asc(pages.id))
    .limit(1);
  if (row === undefined) return null;
  const { frontmatter, ...page } = row;
  const parsed = evidenceLedgerFrontmatterSchema.safeParse(frontmatter);
  if (!parsed.success) return null;
  const entries = parsed.data.entries.map((entry) => ({
    id: entry.id,
    statement: entry.statement,
    label: entry.label,
    source: entry.source,
    confirmedBy: entry.confirmed_by,
    asOf: entry.as_of,
  }));
  return { page: summarySchema.parse(page), entries };
}
