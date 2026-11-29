import { and, asc, eq, sql } from 'drizzle-orm';
import { personaFrontmatterSchema, type Engine } from '@uw/contracts';
import type { Executor } from '@uw/db/client';
import { pages, personas } from '@uw/db/schema';
import { correlatorPersona } from '@uw/harness';

const CORRELATOR_IDENTITY = `agent:${correlatorPersona.slug}`;

export type Correlator = {
  readonly identity: string;
  readonly engine: Engine;
  readonly model: string;
  readonly provider: string | null;
  readonly instructions: string;
};

export async function activeCorrelator(db: Executor): Promise<Correlator | null> {
  const rows = await db
    .select({ frontmatter: pages.frontmatter, bodyMd: pages.bodyMd })
    .from(personas)
    .innerJoin(pages, eq(pages.id, personas.pageId))
    .where(
      and(
        eq(personas.identity, CORRELATOR_IDENTITY),
        eq(pages.type, 'persona'),
        eq(pages.status, 'active'),
        eq(sql`${pages.frontmatter}->>'identity'`, CORRELATOR_IDENTITY),
      ),
    )
    .orderBy(asc(pages.id))
    .limit(1);
  const persona = personaFrontmatterSchema.safeParse(rows[0]?.frontmatter);
  if (!persona.success || rows[0] === undefined) return null;
  const { identity, engine, model, provider } = persona.data;
  return { identity, engine, model, provider, instructions: rows[0].bodyMd };
}
