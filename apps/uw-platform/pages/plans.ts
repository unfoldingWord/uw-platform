import { and, asc, eq, ne, sql } from 'drizzle-orm';
import type { RenderChannel } from '@uw/contracts';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { pages } from '@uw/db/schema';
import { readFilter, summaryColumns, summarySchema, type PageSummary } from './reads.ts';

export type ContextPlan = PageSummary & { readonly bodyMd: string };

type PlanScope = { readonly itemId: string; readonly channel?: RenderChannel };

export async function itemPlan(
  db: Executor,
  actor: Principal,
  scope: PlanScope,
  at: Date,
): Promise<ContextPlan | null> {
  const readable = readFilter(actor, at, scope.channel ?? 'platform');
  if (readable === null) return null;
  const [row] = await db
    .select({ ...summaryColumns, bodyMd: pages.bodyMd })
    .from(pages)
    .where(
      and(
        eq(pages.type, 'plan'),
        ne(pages.status, 'retired'),
        sql`${pages.frontmatter} ->> 'item' = ${scope.itemId}`,
        readable,
      ),
    )
    .orderBy(asc(pages.id))
    .limit(1);
  if (row === undefined) return null;
  const { bodyMd, ...page } = row;
  return { ...summarySchema.parse(page), bodyMd };
}
