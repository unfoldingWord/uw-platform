import { and, eq, sql } from 'drizzle-orm';
import {
  platformFrontmatterSchema,
  platformPageSlug,
  type ErrorReason,
  type JdArea,
} from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Database, Transaction } from '@uw/db/client';
import { pgErrorCode } from '@uw/db/errors';
import { pages } from '@uw/db/schema';
import { sameRepository } from '@uw/harness';
import type { PageRow } from './page-row.ts';
import { snapshot } from './store.ts';

export type DispatchRequest = {
  readonly jdArea: JdArea;
  readonly repository: string;
  readonly allowed: boolean;
  readonly traceId: string;
  readonly at: Date;
};

export type DispatchSet =
  { readonly ok: true } | { readonly ok: false; readonly reason: ErrorReason };

const UNIQUE_VIOLATION = '23505';
const TITLE = 'Platform';
const BODY = 'The repositories the platform may dispatch work onto.';

function lockedPlatform(tx: Transaction, jdArea: string): Promise<PageRow | undefined> {
  return tx
    .select()
    .from(pages)
    .where(
      and(eq(pages.jdArea, jdArea), eq(pages.slug, platformPageSlug), eq(pages.type, 'platform')),
    )
    .for('update')
    .then(([row]) => row);
}

function listedOf(row: PageRow): readonly string[] | null {
  const parsed = platformFrontmatterSchema.safeParse(row.frontmatter);
  return parsed.success ? parsed.data.dispatch_allowed : null;
}

function changedList(
  listed: readonly string[],
  repository: string,
  allowed: boolean,
): readonly string[] | null {
  const present = listed.some((entry) => sameRepository(entry, repository));
  if (present === allowed) return null;
  if (allowed) return [...listed, repository];
  return listed.filter((entry) => !sameRepository(entry, repository));
}

async function created(
  tx: Transaction,
  actor: Principal,
  request: DispatchRequest,
): Promise<DispatchSet> {
  const frontmatter = platformFrontmatterSchema.parse({ dispatch_allowed: [request.repository] });
  const [row] = await tx
    .insert(pages)
    .values({
      id: crypto.randomUUID(),
      type: 'platform',
      jdArea: request.jdArea,
      slug: platformPageSlug,
      title: TITLE,
      parentId: null,
      frontmatter,
      bodyMd: BODY,
      version: 1,
      status: 'active',
    })
    .returning();
  if (row === undefined) throw new Error('an inserted platform page must return its row');
  await snapshot(tx, row, actor, { traceId: request.traceId, requestId: null });
  return { ok: true };
}

async function updated(
  tx: Transaction,
  actor: Principal,
  stored: PageRow,
  request: DispatchRequest,
): Promise<DispatchSet> {
  if (stored.status !== 'active') return { ok: false, reason: 'not_permitted' };
  const listed = listedOf(stored);
  if (listed === null) return { ok: false, reason: 'invalid_frontmatter' };
  const next = changedList(listed, request.repository, request.allowed);
  if (next === null) return { ok: true };
  const checked = platformFrontmatterSchema.safeParse({ dispatch_allowed: next });
  if (!checked.success) return { ok: false, reason: 'invalid_frontmatter' };
  const [row] = await tx
    .update(pages)
    .set({
      frontmatter: checked.data,
      version: sql`${pages.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(eq(pages.id, stored.id))
    .returning();
  if (row === undefined) throw new Error('an updated platform page must return its row');
  await snapshot(tx, row, actor, { traceId: request.traceId, requestId: null });
  return { ok: true };
}

export async function setDispatchAllowed(
  db: Database,
  actor: Principal,
  request: DispatchRequest,
): Promise<DispatchSet> {
  if (!can(actor, 'admin', { kind: 'area', area: request.jdArea }, request.at)) {
    return { ok: false, reason: 'not_permitted' };
  }
  try {
    return await db.transaction(async (tx) => {
      const stored = await lockedPlatform(tx, request.jdArea);
      if (stored !== undefined) return updated(tx, actor, stored, request);
      return request.allowed ? created(tx, actor, request) : { ok: true };
    });
  } catch (error) {
    if (pgErrorCode(error) === UNIQUE_VIOLATION) return { ok: false, reason: 'slug_taken' };
    throw error;
  }
}
