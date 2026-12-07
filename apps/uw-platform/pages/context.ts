import { and, asc, desc, eq, inArray, notInArray, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import {
  evidenceLabelSchema,
  learningFrontmatterSchema,
  learningTierSchema,
  type EvidenceLabel,
  type JdArea,
  type LearningKind,
  type LearningTier,
  type RenderChannel,
} from '@uw/contracts';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { pages } from '@uw/db/schema';
import type { ContextDecision } from './decisions.ts';
import { activeModifiers, notSuperseded } from './learning-links.ts';
import { readFilter, summaryColumns, summarySchema, type PageSummary } from './reads.ts';

const LEARNING_LIMIT = 20;
const AREA_TIER = 3;
const notPackageTypes = ['learning', 'skill'];
const notPackageStatuses = ['retired'];

const fields = learningFrontmatterSchema.shape;
const learningFactsSchema = z.object({
  confidence: fields.confidence,
  as_of: fields.as_of,
  review_by: fields.review_by.default(null),
  supersedes: fields.supersedes.default([]),
  contradicts: fields.contradicts,
  kind: fields.kind,
  modifies: fields.modifies,
});
const tierSchema = z.coerce.number().int().min(1).max(AREA_TIER);

type Learning = {
  readonly page: PageSummary;
  readonly confidence: EvidenceLabel;
  readonly asOf: string;
  readonly reviewBy: string | null;
  readonly supersedes: string[];
  readonly contradicts: boolean;
  readonly kind: LearningKind;
  readonly modifies: string[];
  readonly tier: LearningTier;
};

type InstructionsPage = PageSummary & { readonly bodyMd: string };

type ContextPages = {
  readonly instructions: InstructionsPage | null;
  readonly package: readonly PageSummary[];
  readonly learnings: readonly Learning[];
};

type ContextScope = {
  readonly itemPageId: string | null;
  readonly instructionsPageId: string | null;
  readonly area: JdArea;
  readonly channel?: RenderChannel;
};

type Readable = SQL | undefined;
type OnInvalid = (pageId: string) => void;

const nothing: ContextPages = { instructions: null, package: [], learnings: [] };

async function instructionsPage(
  db: Executor,
  pageId: string | null,
  readable: Readable,
): Promise<InstructionsPage | null> {
  if (pageId === null) return null;
  const [row] = await db
    .select({ ...summaryColumns, bodyMd: pages.bodyMd })
    .from(pages)
    .where(and(eq(pages.id, pageId), readable));
  return row ? { ...summarySchema.parse(row), bodyMd: row.bodyMd } : null;
}

async function packagePages(
  db: Executor,
  pageId: string | null,
  readable: Readable,
): Promise<readonly PageSummary[]> {
  if (pageId === null) return [];
  const child = and(
    eq(pages.parentId, pageId),
    notInArray(pages.type, notPackageTypes),
    notInArray(pages.status, notPackageStatuses),
  );
  const rows = await db
    .select(summaryColumns)
    .from(pages)
    .where(and(or(eq(pages.id, pageId), child), readable))
    .orderBy(desc(sql`${pages.id} = ${pageId}`), asc(pages.id));
  return rows.map((row) => summarySchema.parse(row));
}

function parentTiers(scope: ContextScope): readonly (readonly [string, number])[] {
  const parents = [scope.itemPageId, scope.instructionsPageId];
  return parents.flatMap((id, n) => (id === null ? [] : [[id, n + 1] as const]));
}

function tierOf(tiers: readonly (readonly [string, number])[]): SQL {
  if (tiers.length === 0) return sql`${AREA_TIER}`;
  const whens = tiers.map(([id, tier]) => sql`WHEN ${pages.parentId} = ${id} THEN ${tier}::int`);
  return sql`CASE ${sql.join(whens, sql` `)} ELSE ${AREA_TIER}::int END`;
}

const CALENDAR_DATE = '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$';

function carriesFacts(): SQL | undefined {
  return and(
    inArray(sql`${pages.frontmatter} ->> 'confidence'`, [...evidenceLabelSchema.options]),
    sql`${pages.frontmatter} ->> 'as_of' ~ ${CALENDAR_DATE}`,
  );
}

function learningOf(row: {
  readonly frontmatter: unknown;
  readonly tier: unknown;
}): Learning | null {
  const { frontmatter, tier, ...page } = row;
  const facts = learningFactsSchema.safeParse(frontmatter);
  if (!facts.success) return null;
  const { as_of: asOf, review_by: reviewBy, ...labels } = facts.data;
  const level = learningTierSchema.options[tierSchema.parse(tier) - 1] ?? 'area';
  return { page: summarySchema.parse(page), asOf, reviewBy, ...labels, tier: level };
}

async function applicableLearnings(
  db: Executor,
  scope: ContextScope,
  readable: Readable,
  onInvalid: OnInvalid,
): Promise<readonly Learning[]> {
  const tiers = parentTiers(scope);
  const applies = or(eq(pages.jdArea, scope.area), ...tiers.map(([id]) => eq(pages.parentId, id)));
  const rows = await db
    .select({ ...summaryColumns, frontmatter: pages.frontmatter, tier: tierOf(tiers) })
    .from(pages)
    .where(
      and(
        eq(pages.type, 'learning'),
        eq(pages.status, 'active'),
        applies,
        carriesFacts(),
        notSuperseded(db, readable),
        readable,
      ),
    )
    .orderBy(
      asc(tierOf(tiers)),
      sql`${pages.frontmatter} ->> 'as_of' DESC NULLS LAST`,
      asc(pages.id),
    )
    .limit(LEARNING_LIMIT);
  return rows.flatMap((row) => {
    const found = learningOf(row);
    if (found === null) onInvalid(row.id);
    return found === null ? [] : [found];
  });
}

export async function contextPages(
  db: Executor,
  actor: Principal,
  scope: ContextScope,
  at: Date,
  onInvalid: OnInvalid,
): Promise<ContextPages> {
  const readable = readFilter(actor, at, scope.channel ?? 'platform');
  if (readable === null) return nothing;
  return {
    instructions: await instructionsPage(db, scope.instructionsPageId, readable),
    package: await packagePages(db, scope.itemPageId, readable),
    learnings: await applicableLearnings(db, scope, readable, onInvalid),
  };
}

const MODIFIER_LIMIT = 20;

export async function decisionLearnings(
  db: Executor,
  actor: Principal,
  decisions: readonly ContextDecision[],
  scope: Pick<ContextScope, 'channel'>,
  at: Date,
): Promise<readonly (ContextDecision & { readonly learnings: string[] })[]> {
  const readable = readFilter(actor, at, scope.channel ?? 'platform');
  const ids = decisions.map((decision) => decision.page.id);
  const modifiers = readable === null ? new Map() : await activeModifiers(db, readable, ids);
  return decisions.map((decision) => ({
    ...decision,
    learnings: [...(modifiers.get(decision.page.id) ?? [])].slice(0, MODIFIER_LIMIT),
  }));
}
