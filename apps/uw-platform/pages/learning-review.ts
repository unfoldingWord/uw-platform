import type {
  ErrorReason,
  Page,
  ReconfirmLearningCommand,
  RetireLearningCommand,
} from '@uw/contracts';
import { daysAfterDate, formatDate, isoDateSchema } from '@uw/core/dates';
import type { Principal } from '@uw/core/principal';
import type { Database } from '@uw/db/client';
import {
  readPage,
  updateCheckedPage,
  type CheckedSave,
  type PageRefusal,
  type PageResult,
} from './store.ts';

export type LearningReview = ReconfirmLearningCommand | RetireLearningCommand;

const LEARNING_REVIEW_DAYS = 90;

const decaying: ReadonlySet<unknown> = new Set(['assumed', 'inferred']);

function refused(reason: ErrorReason, why?: string): PageRefusal {
  return { ok: false, reason, detail: why === undefined ? {} : { why } };
}

function dateOf(value: unknown): string | null {
  const day = isoDateSchema.safeParse(value);
  return day.success ? day.data : null;
}

export function reviewDateOf(frontmatter: Readonly<Record<string, unknown>>): string | null {
  const due = dateOf(frontmatter['review_by']);
  if (due !== null) return due;
  const asOf = dateOf(frontmatter['as_of']);
  return asOf === null ? null : daysAfterDate(asOf, LEARNING_REVIEW_DAYS);
}

export function staleLearning(page: Page, at: Date): boolean {
  if (page.type !== 'learning') return false;
  const named = dateOf(page.frontmatter['review_by']) !== null;
  if (!named && !decaying.has(page.frontmatter['confidence'])) return false;
  const due = reviewDateOf(page.frontmatter);
  return due !== null && due < formatDate(at);
}

function statusFor(review: LearningReview): CheckedSave['statusFor'] {
  return (stored) => {
    if (stored.type !== 'learning') return refused('malformed_command', 'not_a_learning');
    if (stored.status !== 'active') return refused('not_permitted', 'not_active');
    return review.command === 'retire_learning' ? 'retired' : 'active';
  };
}

function frontmatterFor(review: LearningReview, page: Page, at: Date): Page['frontmatter'] {
  if (review.command === 'retire_learning') return page.frontmatter;
  const today = formatDate(at);
  return {
    ...page.frontmatter,
    confidence: 'confirmed',
    as_of: today,
    review_by: daysAfterDate(today, LEARNING_REVIEW_DAYS),
  };
}

export async function reviewLearning(
  db: Database,
  actor: Principal,
  review: LearningReview,
  traceId: string,
  at: Date,
): Promise<PageResult | PageRefusal> {
  if (actor.kind !== 'person') return refused('not_permitted');
  const page = await readPage(db, actor, review.pageId, at);
  if (page === null) return refused('page_not_found');
  const command = {
    command: 'update_page' as const,
    requestId: review.requestId,
    pageId: page.id,
    expectedVersion: review.expectedVersion,
    slug: page.slug,
    title: page.title,
    parentId: page.parentId,
    frontmatter: frontmatterFor(review, page, at),
    bodyMd: page.bodyMd,
  };
  return updateCheckedPage(db, actor, { command, statusFor: statusFor(review) }, { traceId, at });
}
