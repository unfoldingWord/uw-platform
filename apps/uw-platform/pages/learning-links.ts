import { and, asc, desc, eq, inArray, ne, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import {
  learningKindSchema,
  pageStatusSchema,
  type LearningKind,
  type PageStatus,
} from '@uw/contracts';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { pages } from '@uw/db/schema';
import { readFilter } from './reads.ts';

const LINK_LIMIT = 50;
const STRING_IDS = '$[*] ? (@.type() == "string")';

const idsSchema = z.array(z.string()).catch([]);
const fieldsSchema = z.record(z.string(), z.unknown()).catch({});
const kindSchema = learningKindSchema.catch('lesson');
const linkedSchema = z.object({ id: z.string(), title: z.string(), status: pageStatusSchema });

type Readable = SQL | undefined;
type LinkedPage = { readonly id: string; readonly title: string; readonly status: PageStatus };
type LinkedLearning = LinkedPage & { readonly kind: LearningKind };
type Shown = { readonly id: string; readonly type: string; readonly frontmatter: unknown };

export type LearningLinks =
  | { readonly type: 'decision'; readonly learnings: readonly LinkedLearning[] }
  | {
      readonly type: 'learning';
      readonly decisions: readonly LinkedPage[];
      readonly contradicted: readonly LinkedPage[];
    };

function idsIn(field: 'supersedes' | 'modifies'): SQL {
  return sql`jsonb_path_query_array(${pages.frontmatter} -> ${field}, ${STRING_IDS}::jsonpath)`;
}

export function notSuperseded(db: Executor, readable: Readable): SQL {
  const superseding = db
    .select({ id: sql<string>`jsonb_array_elements_text(${idsIn('supersedes')})` })
    .from(pages)
    .where(and(eq(pages.type, 'learning'), eq(pages.status, 'active'), readable));
  return sql`${pages.id}::text NOT IN (${superseding})`;
}

function modifiesAny(decisionIds: readonly string[]): SQL {
  const named = inArray(sql`modified.id`, [...decisionIds]);
  return sql`EXISTS (SELECT 1 FROM jsonb_array_elements_text(${idsIn('modifies')}) AS modified(id) WHERE ${named})`;
}

function fieldOf(frontmatter: unknown, field: string): unknown {
  return new Map(Object.entries(fieldsSchema.parse(frontmatter))).get(field);
}

function idsOf(frontmatter: unknown, field: 'supersedes' | 'modifies'): readonly string[] {
  return idsSchema.parse(fieldOf(frontmatter, field));
}

export async function activeModifiers(
  db: Executor,
  readable: Readable,
  decisionIds: readonly string[],
): Promise<ReadonlyMap<string, readonly string[]>> {
  if (decisionIds.length === 0) return new Map();
  const rows = await db
    .select({ id: pages.id, frontmatter: pages.frontmatter })
    .from(pages)
    .where(
      and(
        eq(pages.type, 'learning'),
        eq(pages.status, 'active'),
        modifiesAny(decisionIds),
        notSuperseded(db, readable),
        readable,
      ),
    )
    .orderBy(desc(sql`${pages.frontmatter} ->> 'as_of'`), asc(pages.id));
  return new Map(
    decisionIds.map((decisionId) => [
      decisionId,
      rows
        .filter((row) => idsOf(row.frontmatter, 'modifies').includes(decisionId))
        .map((row) => row.id),
    ]),
  );
}

function linkedOf(row: unknown): LinkedPage {
  return linkedSchema.parse(row);
}

async function learningsModifying(
  db: Executor,
  readable: Readable,
  decisionId: string,
): Promise<readonly LinkedLearning[]> {
  const rows = await db
    .select({
      id: pages.id,
      title: pages.title,
      status: pages.status,
      frontmatter: pages.frontmatter,
    })
    .from(pages)
    .where(
      and(
        eq(pages.type, 'learning'),
        ne(pages.status, 'retired'),
        modifiesAny([decisionId]),
        readable,
      ),
    )
    .orderBy(desc(sql`${pages.frontmatter} ->> 'as_of'`), asc(pages.id))
    .limit(LINK_LIMIT);
  return rows.map(({ frontmatter, ...row }) => ({
    ...linkedOf(row),
    kind: kindSchema.parse(fieldOf(frontmatter, 'kind')),
  }));
}

async function pagesNamed(
  db: Executor,
  readable: Readable,
  ids: readonly string[],
  type: 'decision' | 'learning',
): Promise<readonly LinkedPage[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .select({ id: pages.id, title: pages.title, status: pages.status })
    .from(pages)
    .where(and(inArray(sql`${pages.id}::text`, [...ids]), eq(pages.type, type), readable))
    .orderBy(asc(pages.title), asc(pages.id));
  return rows.map(linkedOf);
}

async function stillContradicted(
  db: Executor,
  readable: Readable,
  shown: Shown,
): Promise<readonly LinkedPage[]> {
  if (fieldOf(shown.frontmatter, 'contradicts') !== true) return [];
  const named = await pagesNamed(db, readable, idsOf(shown.frontmatter, 'supersedes'), 'learning');
  return named.filter((page) => page.status !== 'retired');
}

export async function learningLinks(
  db: Executor,
  actor: Principal,
  shown: Shown,
  at: Date,
): Promise<LearningLinks | null> {
  const readable = readFilter(actor, at, 'platform');
  if (readable === null) return null;
  if (shown.type === 'decision') {
    return { type: 'decision', learnings: await learningsModifying(db, readable, shown.id) };
  }
  if (shown.type !== 'learning') return null;
  return {
    type: 'learning',
    decisions: await pagesNamed(db, readable, idsOf(shown.frontmatter, 'modifies'), 'decision'),
    contradicted: await stillContradicted(db, readable, shown),
  };
}
