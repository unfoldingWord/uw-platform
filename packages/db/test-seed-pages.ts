import { and, eq, ne, sql } from 'drizzle-orm';
import type { AnyExecutor } from './any-database.ts';
import { pages, pageVersions, personas } from './schema.ts';

export type Projection = {
  readonly identity: string;
  readonly harnessId: string;
  readonly pageId: string;
  readonly activatedVersion: number;
};

export async function upsertProjection(db: AnyExecutor, row: Projection): Promise<void> {
  await db
    .delete(personas)
    .where(and(eq(personas.pageId, row.pageId), ne(personas.identity, row.identity)));
  const { identity, ...values } = row;
  await db
    .insert(personas)
    .values({ identity, ...values })
    .onConflictDoUpdate({ target: personas.identity, set: values });
}

export type PageRewrite = {
  readonly bodyMd?: string;
  readonly frontmatter?: Readonly<Record<string, unknown>>;
  readonly status?: 'draft' | 'suggested' | 'active' | 'retired';
};

export async function rewritePageOf(
  db: AnyExecutor,
  pageId: string,
  change: PageRewrite,
): Promise<void> {
  await db
    .update(pages)
    .set({ ...change, version: sql`${pages.version} + 1` })
    .where(eq(pages.id, pageId));
}

export async function snapshotPageOf(db: AnyExecutor, pageId: string): Promise<void> {
  const [page] = await db.select().from(pages).where(eq(pages.id, pageId));
  if (page === undefined) throw new Error(`no page ${pageId} to snapshot`);
  await snapshotSeededPage(db, page);
}

export async function snapshotSeededPage(
  db: AnyExecutor,
  page: typeof pages.$inferSelect,
): Promise<void> {
  await db
    .insert(pageVersions)
    .values({
      pageId: page.id,
      version: page.version,
      type: page.type,
      jdArea: page.jdArea,
      slug: page.slug,
      title: page.title,
      parentId: page.parentId,
      frontmatter: page.frontmatter,
      bodyMd: page.bodyMd,
      status: page.status,
      editSource: 'agent:seed',
    })
    .onConflictDoNothing();
}

export async function rewritePageFrontmatter(
  db: AnyExecutor,
  pageId: string,
  frontmatter: Readonly<Record<string, unknown>>,
): Promise<void> {
  const [page] = await db
    .update(pages)
    .set({ frontmatter })
    .where(eq(pages.id, pageId))
    .returning({ version: pages.version });
  if (page === undefined) return;
  await db
    .update(pageVersions)
    .set({ frontmatter })
    .where(and(eq(pageVersions.pageId, pageId), eq(pageVersions.version, page.version)));
}
