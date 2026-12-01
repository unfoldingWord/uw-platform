import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { intakeFrontmatterSchema, type IntakeFrontmatter, type IntakeKind } from '@uw/contracts';
import { can, readableAreas } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { pageVersions, pages } from '@uw/db/schema';

const LIMIT = 200;

export type IntakeLine = {
  readonly pageId: string;
  readonly title: string;
  readonly jdArea: string;
  readonly bodyMd: string;
  readonly version: number;
  readonly createdAt: Date;
  readonly filedBy: string | null;
  readonly intake: IntakeFrontmatter;
  readonly writer: boolean;
};

function areaClause(actor: Principal, at: Date) {
  const readable = readableAreas(actor, at);
  if (readable.kind === 'all') return undefined;
  return readable.areas.length === 0 ? sql`false` : inArray(pages.jdArea, [...readable.areas]);
}

export async function suggestedIntake(
  db: Executor,
  actor: Principal,
  kind: IntakeKind | null,
  at: Date,
): Promise<IntakeLine[]> {
  const rows = await db
    .select({
      pageId: pages.id,
      title: pages.title,
      jdArea: pages.jdArea,
      bodyMd: pages.bodyMd,
      version: pages.version,
      createdAt: pages.createdAt,
      frontmatter: pages.frontmatter,
      filedBy: pageVersions.editSource,
    })
    .from(pages)
    .leftJoin(pageVersions, and(eq(pageVersions.pageId, pages.id), eq(pageVersions.version, 1)))
    .where(and(eq(pages.type, 'intake'), eq(pages.status, 'suggested'), areaClause(actor, at)))
    .orderBy(asc(pages.createdAt))
    .limit(LIMIT);
  return rows.flatMap(({ frontmatter, ...row }) => {
    const intake = intakeFrontmatterSchema.safeParse(frontmatter);
    if (!intake.success || (kind !== null && intake.data.kind !== kind)) return [];
    const writer = can(actor, 'write', { kind: 'area', area: row.jdArea }, at);
    return [{ ...row, intake: intake.data, writer }];
  });
}
