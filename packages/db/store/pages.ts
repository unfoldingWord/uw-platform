import { and, asc, eq, inArray, ne, or, sql, type SQL } from 'drizzle-orm';
import {
  frontmatterSchema,
  pageStatusSchema,
  pageTypeSchema,
  platformPageSlug,
} from '@uw/contracts';
import { isoDateSchema } from '@uw/core/dates';
import type { AnyExecutor } from '../any-database.ts';
import { pages, pageVersions, personas } from '../schema.ts';
import type { PageFacts, PageTitle, PagesGateway, PersonaActivation, PlanWrite } from './types.ts';

const factColumns = {
  id: pages.id,
  type: pages.type,
  status: pages.status,
  jdArea: pages.jdArea,
  title: pages.title,
  bodyMd: pages.bodyMd,
  frontmatter: pages.frontmatter,
  version: pages.version,
};

type FactRow = { [K in keyof typeof factColumns]: (typeof factColumns)[K]['_']['data'] };

export function toFacts(row: FactRow): PageFacts {
  return {
    id: row.id,
    jdArea: row.jdArea,
    title: row.title,
    bodyMd: row.bodyMd,
    version: row.version,
    type: pageTypeSchema.parse(row.type),
    status: pageStatusSchema.parse(row.status),
    frontmatter: frontmatterSchema.parse(row.frontmatter),
  };
}

async function factsWhere(executor: AnyExecutor, where: SQL | undefined) {
  const rows = await executor.select(factColumns).from(pages).where(where).orderBy(asc(pages.id));
  return rows.map(toFacts);
}

const maxLearnings = 5000;
const isoDayPattern = '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';

function dateField(field: 'review_by' | 'as_of'): SQL {
  const text = sql`(${pages.frontmatter}->>${field})`;
  return sql`CASE WHEN ${text} ~ ${isoDayPattern} AND pg_input_is_valid(${text}, 'date') THEN ${text}::date END`;
}

async function staleLearnings(
  executor: AnyExecutor,
  today: string,
  limit: number,
): Promise<readonly PageFacts[]> {
  const day = isoDateSchema.safeParse(today);
  if (!day.success) throw new RangeError(`today is a calendar date, not ${today}`);
  learningLimit(limit);
  const reviewBy = dateField('review_by');
  const decaying = inArray(sql`${pages.frontmatter}->>'confidence'`, ['assumed', 'inferred']);
  const decayed = sql`${reviewBy} IS NULL AND ${decaying} AND ${dateField('as_of')} + 90 < ${day.data}::date`;
  const rows = await executor
    .select(factColumns)
    .from(pages)
    .where(
      and(
        eq(pages.type, 'learning'),
        ne(pages.status, 'retired'),
        or(sql`${reviewBy} < ${day.data}::date`, decayed),
      ),
    )
    .orderBy(asc(pages.id))
    .limit(limit);
  return rows.map(toFacts);
}

function learningLimit(limit: number): void {
  if (!Number.isInteger(limit) || limit < 1 || limit > maxLearnings) {
    throw new RangeError(`a learning read holds 1 to ${maxLearnings} pages, not ${limit}`);
  }
}

const STRING_IDS = '$[*] ? (@.type() == "string")';

async function contradictions(executor: AnyExecutor, limit: number): Promise<readonly PageFacts[]> {
  learningLimit(limit);
  const superseded = sql`jsonb_path_query_array(${pages.frontmatter} -> 'supersedes', ${STRING_IDS}::jsonpath)`;
  const stillLive = sql`EXISTS (SELECT 1 FROM ${pages} AS older WHERE older.type = 'learning' AND older.status <> 'retired' AND ${superseded} @> jsonb_build_array(older.id::text))`;
  const rows = await executor
    .select(factColumns)
    .from(pages)
    .where(
      and(
        eq(pages.type, 'learning'),
        ne(pages.status, 'retired'),
        sql`${pages.frontmatter} -> 'contradicts' = 'true'::jsonb`,
        stillLive,
      ),
    )
    .orderBy(asc(pages.id))
    .limit(limit);
  return rows.map(toFacts);
}

const newerThanActivated = and(
  eq(pages.status, 'active'),
  sql`${pages.version} > (SELECT ${personas.activatedVersion} FROM ${personas} WHERE ${personas.pageId} = ${pages.id})`,
);

async function activatePersona(
  executor: AnyExecutor,
  activation: PersonaActivation,
): Promise<PageFacts | null> {
  const [row] = await executor
    .update(pages)
    .set({
      status: 'active',
      version: sql`${pages.version} + 1`,
      frontmatter: sql`jsonb_set(${pages.frontmatter}, '{status}', '"active"')`,
      updatedAt: sql`now()`,
    })
    .where(
      and(
        eq(pages.id, activation.pageId),
        eq(pages.type, 'persona'),
        or(eq(pages.status, 'suggested'), newerThanActivated),
        eq(pages.version, activation.expectedVersion),
      ),
    )
    .returning();
  if (row === undefined) return null;
  await executor.insert(pageVersions).values({
    pageId: row.id,
    version: row.version,
    type: row.type,
    jdArea: row.jdArea,
    slug: row.slug,
    title: row.title,
    parentId: row.parentId,
    frontmatter: row.frontmatter,
    bodyMd: row.bodyMd,
    status: row.status,
    editSource: activation.editSource,
    traceId: activation.traceId,
  });
  return toFacts(row);
}

async function platformFor(executor: AnyExecutor, jdArea: string): Promise<PageFacts | null> {
  const [row] = await executor
    .select(factColumns)
    .from(pages)
    .where(
      and(eq(pages.jdArea, jdArea), eq(pages.slug, platformPageSlug), eq(pages.type, 'platform')),
    )
    .limit(1);
  return row === undefined ? null : toFacts(row);
}

const SKILL_LIST_LIMIT = 200;

function skillsFor(executor: AnyExecutor, jdArea: string): Promise<readonly PageTitle[]> {
  return executor
    .select({ id: pages.id, title: pages.title })
    .from(pages)
    .where(and(eq(pages.jdArea, jdArea), eq(pages.type, 'skill')))
    .orderBy(asc(pages.title), asc(pages.id))
    .limit(SKILL_LIST_LIMIT);
}

const PERSONA_LIST_LIMIT = 200;

async function personasOf(executor: AnyExecutor, harnessId: string): Promise<readonly PageFacts[]> {
  const rows = await executor
    .select(factColumns)
    .from(pages)
    .where(and(eq(pages.type, 'persona'), sql`${pages.frontmatter}->>'harness' = ${harnessId}`))
    .orderBy(asc(pages.title), asc(pages.id))
    .limit(PERSONA_LIST_LIMIT);
  return rows.map(toFacts);
}

async function ledgerFor(executor: AnyExecutor, itemId: string): Promise<PageFacts | null> {
  const [row] = await executor
    .select(factColumns)
    .from(pages)
    .where(
      and(
        eq(pages.type, 'evidence_ledger'),
        ne(pages.status, 'retired'),
        sql`${pages.frontmatter} -> 'subject' ->> 'item' = ${itemId}`,
      ),
    )
    .orderBy(asc(pages.id))
    .limit(1);
  return row === undefined ? null : toFacts(row);
}

const planOf = (itemId: string) =>
  and(
    eq(pages.type, 'plan'),
    ne(pages.status, 'retired'),
    sql`${pages.frontmatter} ->> 'item' = ${itemId}`,
  );

async function planFor(executor: AnyExecutor, itemId: string): Promise<PageFacts | null> {
  const [row] = await executor
    .select(factColumns)
    .from(pages)
    .where(planOf(itemId))
    .orderBy(asc(pages.id))
    .limit(1);
  return row === undefined ? null : toFacts(row);
}

async function writtenPlan(executor: AnyExecutor, plan: PlanWrite) {
  const fields = {
    title: plan.title,
    frontmatter: plan.frontmatter,
    bodyMd: plan.bodyMd,
    updatedAt: sql`now()`,
  };
  const [updated] = await executor
    .update(pages)
    .set({ ...fields, version: sql`${pages.version} + 1` })
    .where(planOf(plan.itemId))
    .returning();
  if (updated !== undefined) return updated;
  const [inserted] = await executor
    .insert(pages)
    .values({
      id: plan.pageId,
      type: 'plan',
      jdArea: plan.jdArea,
      slug: plan.slug,
      title: plan.title,
      parentId: null,
      frontmatter: plan.frontmatter,
      bodyMd: plan.bodyMd,
      version: 1,
      status: 'active',
    })
    .returning();
  if (inserted === undefined) throw new Error('the plan page was not written');
  return inserted;
}

async function writePlan(executor: AnyExecutor, plan: PlanWrite): Promise<PageFacts> {
  const row = await writtenPlan(executor, plan);
  await executor.insert(pageVersions).values({
    pageId: row.id,
    version: row.version,
    type: row.type,
    jdArea: row.jdArea,
    slug: row.slug,
    title: row.title,
    parentId: row.parentId,
    frontmatter: row.frontmatter,
    bodyMd: row.bodyMd,
    status: row.status,
    editSource: plan.editSource,
    traceId: plan.traceId,
  });
  return toFacts(row);
}

export function bindPages(executor: AnyExecutor): PagesGateway {
  return {
    read: {
      facts: async (pageIds) => {
        if (pageIds.length === 0) return [];
        return factsWhere(executor, inArray(pages.id, [...pageIds]));
      },
      staleLearnings: (today, limit) => staleLearnings(executor, today, limit),
      contradictions: (limit) => contradictions(executor, limit),
      platformFor: (jdArea) => platformFor(executor, jdArea),
      skillsFor: (jdArea) => skillsFor(executor, jdArea),
      personasOf: (harnessId) => personasOf(executor, harnessId),
      ledgerFor: (itemId) => ledgerFor(executor, itemId),
      planFor: (itemId) => planFor(executor, itemId),
    },
    write: {
      activatePersona: (activation) => activatePersona(executor, activation),
      writePlan: (plan) => writePlan(executor, plan),
    },
  };
}
