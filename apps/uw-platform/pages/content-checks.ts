import { and, eq, inArray, ne } from 'drizzle-orm';
import type { ErrorReason } from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { pages } from '@uw/db/schema';
import { ledgerRefusal } from './ledger-checks.ts';
import { appliesToNode, missingSections } from './validate.ts';

const targetTypes = ['portfolio', 'program', 'project', 'product'] as const;

export type ContentRefusal = {
  readonly ok: false;
  readonly reason: ErrorReason;
  readonly detail: Readonly<Record<string, string | readonly string[]>>;
};

export type CheckedContent = {
  readonly pageId?: string;
  readonly jdArea?: string;
  readonly type: string;
  readonly frontmatter: Readonly<Record<string, unknown>>;
  readonly bodyMd: string;
};

function appliesToOf(content: CheckedContent): string | null {
  if (!appliesToNode(content.type)) return null;
  const target = content.frontmatter['applies_to'];
  return typeof target === 'string' ? target : null;
}

async function targetReadable(
  db: Executor,
  actor: Principal,
  targetId: string,
  at: Date,
): Promise<boolean> {
  const [row] = await db
    .select({ jdArea: pages.jdArea })
    .from(pages)
    .where(
      and(
        eq(pages.id, targetId),
        inArray(pages.type, [...targetTypes]),
        ne(pages.status, 'retired'),
      ),
    );
  return row !== undefined && can(actor, 'read', { kind: 'area', area: row.jdArea }, at);
}

function programsOf(content: CheckedContent): readonly string[] {
  if (content.type !== 'impact_story') return [];
  const named = content.frontmatter['programs'];
  return Array.isArray(named) ? named.filter((id): id is string => typeof id === 'string') : [];
}

async function unreadablePrograms(
  db: Executor,
  actor: Principal,
  ids: readonly string[],
  at: Date,
): Promise<readonly string[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .select({ id: pages.id, jdArea: pages.jdArea })
    .from(pages)
    .where(
      and(inArray(pages.id, [...ids]), eq(pages.type, 'program'), ne(pages.status, 'retired')),
    );
  const readable = new Set(
    rows
      .filter((row) => can(actor, 'read', { kind: 'area', area: row.jdArea }, at))
      .map((row) => row.id),
  );
  return ids.filter((id) => !readable.has(id));
}

function modifiesOf(content: CheckedContent): readonly string[] {
  if (content.type !== 'learning') return [];
  const named = content.frontmatter['modifies'];
  return Array.isArray(named) ? named.filter((id): id is string => typeof id === 'string') : [];
}

async function unreadableDecisions(
  db: Executor,
  actor: Principal,
  ids: readonly string[],
  at: Date,
): Promise<readonly string[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .select({ id: pages.id, jdArea: pages.jdArea })
    .from(pages)
    .where(
      and(inArray(pages.id, [...ids]), eq(pages.type, 'decision'), ne(pages.status, 'retired')),
    );
  const readable = new Set(
    rows
      .filter((row) => can(actor, 'read', { kind: 'area', area: row.jdArea }, at))
      .map((row) => row.id),
  );
  return ids.filter((id) => !readable.has(id));
}

async function linkRefusal(
  db: Executor,
  actor: Principal,
  content: CheckedContent,
  at: Date,
): Promise<ContentRefusal | null> {
  const programs = await unreadablePrograms(db, actor, programsOf(content), at);
  if (programs.length > 0) {
    return { ok: false, reason: 'program_not_found', detail: { programs } };
  }
  const decisions = await unreadableDecisions(db, actor, modifiesOf(content), at);
  if (decisions.length > 0) {
    return { ok: false, reason: 'decision_not_found', detail: { decisions } };
  }
  return null;
}

export async function contentRefusal(
  db: Executor,
  actor: Principal,
  content: CheckedContent,
  at: Date,
): Promise<ContentRefusal | null> {
  const missing = missingSections(content.type, content.bodyMd);
  if (missing.length > 0) {
    return { ok: false, reason: 'sections_missing', detail: { missing } };
  }
  const linked =
    (await linkRefusal(db, actor, content, at)) ?? (await ledgerRefusal(db, actor, content, at));
  if (linked !== null) return linked;
  const target = appliesToOf(content);
  if (target === null || (await targetReadable(db, actor, target, at))) return null;
  return { ok: false, reason: 'applies_to_not_found', detail: { appliesTo: target } };
}
