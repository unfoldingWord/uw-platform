import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { personaFrontmatterSchema, type Identity } from '@uw/contracts';
import type { AnyExecutor } from '../any-database.ts';
import { pages, pageVersions, personas } from '../schema.ts';
import { toFacts } from './pages.ts';
import { refusing } from './refusal.ts';
import type { PageFacts, PersonaRow, PersonasGateway } from './types.ts';

const runningStatuses = ['active', 'suggested'];

const activatedColumns = {
  id: pageVersions.pageId,
  type: pageVersions.type,
  status: pageVersions.status,
  jdArea: pages.jdArea,
  title: pageVersions.title,
  bodyMd: pageVersions.bodyMd,
  frontmatter: pageVersions.frontmatter,
  version: pageVersions.version,
};

async function byIdentity(executor: AnyExecutor, identity: Identity): Promise<PersonaRow | null> {
  const [row] = await executor.select().from(personas).where(eq(personas.identity, identity));
  if (row === undefined) return null;
  return {
    identity,
    harnessId: row.harnessId,
    pageId: row.pageId,
    activatedVersion: row.activatedVersion,
  };
}

async function active(
  executor: AnyExecutor,
  identity: Identity,
  harnessId: string,
): Promise<PageFacts | null> {
  const [row] = await executor
    .select(activatedColumns)
    .from(personas)
    .innerJoin(pages, eq(pages.id, personas.pageId))
    .innerJoin(
      pageVersions,
      and(
        eq(pageVersions.pageId, personas.pageId),
        eq(pageVersions.version, personas.activatedVersion),
      ),
    )
    .where(
      and(
        eq(personas.identity, identity),
        eq(personas.harnessId, harnessId),
        eq(pages.type, 'persona'),
        inArray(pages.status, runningStatuses),
        eq(pageVersions.type, 'persona'),
        eq(pageVersions.status, 'active'),
        eq(sql`${pageVersions.frontmatter}->>'identity'`, personas.identity),
        eq(sql`${pageVersions.frontmatter}->>'harness'`, sql`${personas.harnessId}::text`),
      ),
    );
  if (row === undefined) return null;
  if (!personaFrontmatterSchema.safeParse(row.frontmatter).success) return null;
  return toFacts(row);
}

async function activatedPage(executor: AnyExecutor, pageId: string): Promise<PageFacts | null> {
  const [row] = await executor
    .select(activatedColumns)
    .from(personas)
    .innerJoin(pages, eq(pages.id, personas.pageId))
    .innerJoin(
      pageVersions,
      and(
        eq(pageVersions.pageId, personas.pageId),
        eq(pageVersions.version, personas.activatedVersion),
      ),
    )
    .where(
      and(
        eq(personas.pageId, pageId),
        eq(pages.type, 'persona'),
        inArray(pages.status, runningStatuses),
        eq(pageVersions.status, 'active'),
      ),
    );
  return row === undefined ? null : toFacts(row);
}

async function activatedVersion(executor: AnyExecutor, pageId: string): Promise<number | null> {
  const [row] = await executor
    .select({ version: personas.activatedVersion })
    .from(personas)
    .where(eq(personas.pageId, pageId));
  return row?.version ?? null;
}

async function upsert(executor: AnyExecutor, row: PersonaRow): Promise<void> {
  await executor
    .delete(personas)
    .where(and(eq(personas.pageId, row.pageId), ne(personas.identity, row.identity)));
  const values = {
    harnessId: row.harnessId,
    pageId: row.pageId,
    activatedVersion: row.activatedVersion,
  };
  await executor
    .insert(personas)
    .values({ identity: row.identity, ...values })
    .onConflictDoUpdate({ target: personas.identity, set: values });
}

export function bindPersonas(executor: AnyExecutor): PersonasGateway {
  return {
    read: {
      byIdentity: (identity) => byIdentity(executor, identity),
      active: (identity, harnessId) => active(executor, identity, harnessId),
      activatedPage: (pageId) => activatedPage(executor, pageId),
      activatedVersion: (pageId) => activatedVersion(executor, pageId),
    },
    write: { upsert: (row) => refusing(() => upsert(executor, row)) },
  };
}
