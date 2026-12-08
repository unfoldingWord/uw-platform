import { and, eq, ne } from 'drizzle-orm';
import { propertyRuleSchema, type JdArea, type Page } from '@uw/contracts';
import { propertyAccess } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { collectionProperties } from '@uw/db/schema';

type CollectionPage = {
  readonly collectionId: string | null;
  readonly areas: readonly JdArea[];
};

type Reader = { readonly actor: Principal; readonly at: Date };

async function withheldKeys(
  db: Executor,
  reader: Reader,
  collectionId: string,
  areas: readonly JdArea[],
): Promise<ReadonlySet<string>> {
  const rows = await db
    .select({ key: collectionProperties.key, definition: collectionProperties.definition })
    .from(collectionProperties)
    .where(
      and(
        eq(collectionProperties.collectionId, collectionId),
        ne(collectionProperties.classification, 'internal'),
      ),
    );
  const withheld = rows.filter((row) => {
    const rule = propertyRuleSchema.safeParse((row.definition as { rule?: unknown }).rule);
    if (!rule.success || areas.length === 0) return true;
    return areas.some((area) => propertyAccess(reader.actor, rule.data, area, reader.at) !== 'all');
  });
  return new Set(withheld.map((row) => row.key));
}

export type ShownPage = { readonly page: Page; readonly withheld: boolean };

export async function shownFieldsIn(
  db: Executor,
  reader: Reader,
  page: Page,
  row: CollectionPage,
): Promise<ShownPage> {
  if (row.collectionId === null) return { page, withheld: false };
  const withheld = await withheldKeys(db, reader, row.collectionId, row.areas);
  const entries = Object.entries(page.frontmatter);
  const kept = entries.filter(([key]) => !withheld.has(key));
  if (kept.length === entries.length) return { page, withheld: false };
  return { page: { ...page, frontmatter: Object.fromEntries(kept) }, withheld: true };
}

export function shownFields(
  db: Executor,
  actor: Principal,
  page: Page,
  collectionId: string | null,
  at: Date,
): Promise<ShownPage> {
  return shownFieldsIn(db, { actor, at }, page, { collectionId, areas: [page.jdArea] });
}

export async function withoutWithheld(
  db: Executor,
  actor: Principal,
  page: Page,
  collectionId: string | null,
  at: Date,
): Promise<Page> {
  return (await shownFields(db, actor, page, collectionId, at)).page;
}
