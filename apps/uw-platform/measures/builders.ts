import { and, eq, inArray, sql } from 'drizzle-orm';
import { personaFrontmatterSchema, type VerbName } from '@uw/contracts';
import type { Executor } from '@uw/db/client';
import { pages, personas } from '@uw/db/schema';

const DASHBOARD_BUILDING_VERBS: readonly VerbName[] = ['save_measure', 'save_dashboard'];

function buildsDashboards(frontmatter: unknown): boolean {
  const parsed = personaFrontmatterSchema.safeParse(frontmatter);
  if (!parsed.success) return false;
  const { toolset } = parsed.data;
  return DASHBOARD_BUILDING_VERBS.every((verb) => toolset.includes(verb));
}

export async function dashboardBuilders(
  db: Executor,
  harnessIds: readonly string[],
): Promise<ReadonlySet<string>> {
  if (harnessIds.length === 0) return new Set();
  const rows = await db
    .select({ harnessId: personas.harnessId, frontmatter: pages.frontmatter })
    .from(personas)
    .innerJoin(pages, eq(pages.id, personas.pageId))
    .where(
      and(
        inArray(personas.harnessId, [...harnessIds]),
        eq(pages.type, 'persona'),
        eq(pages.status, 'active'),
        eq(sql`${pages.frontmatter}->>'harness'`, sql`${personas.harnessId}::text`),
      ),
    );
  return new Set(
    rows.filter((row) => buildsDashboards(row.frontmatter)).map((row) => row.harnessId),
  );
}
