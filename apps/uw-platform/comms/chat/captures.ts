import { QUOTE_CONTEXT_LENGTH, type ErrorReason, type Page } from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Database } from '@uw/db/client';
import { isGatedType } from '../../pages/gating.ts';
import { proposeReviewSet } from '../../pages/review-sets.ts';
import { readPage, updatePage } from '../../pages/store.ts';
import { applied, insertionUnder, type CaptureHeading, type Insertion } from './sections.ts';

const REVIEW_SET_NAME = 'Captured from chat';
const CAPTURE_ATTEMPTS = 3;
const UNANCHORED: ReadonlySet<ErrorReason> = new Set(['anchor_orphaned', 'changes_overlap']);

export type Capture = {
  readonly pageId: string;
  readonly heading: CaptureHeading;
  readonly line: string;
  readonly requestId: string;
};

export type Captured =
  | { readonly ok: true; readonly outcome: 'captured'; readonly reviewSetId: null }
  | { readonly ok: true; readonly outcome: 'review_set'; readonly reviewSetId: string }
  | { readonly ok: false; readonly reason: ErrorReason };

type Write = { readonly traceId: string; readonly at: Date };

function refusedAs(reason: ErrorReason): Captured {
  return { ok: false, reason: UNANCHORED.has(reason) ? 'capture_no_anchor' : reason };
}

async function appendOpen(
  db: Database,
  actor: Principal,
  page: Page,
  edit: { readonly insertion: Insertion; readonly requestId: string },
  write: Write,
): Promise<Captured> {
  const command = {
    command: 'update_page' as const,
    requestId: edit.requestId,
    pageId: page.id,
    expectedVersion: page.version,
    slug: page.slug,
    title: page.title,
    parentId: page.parentId,
    frontmatter: page.frontmatter,
    bodyMd: applied(page.bodyMd, edit.insertion),
    status: page.status,
  };
  const saved = await updatePage(db, actor, command, write.traceId, write.at);
  return saved.ok ? { ok: true, outcome: 'captured', reviewSetId: null } : refusedAs(saved.reason);
}

async function proposeGated(
  db: Database,
  actor: Principal,
  page: Page,
  edit: { readonly insertion: Insertion; readonly requestId: string },
  write: Write,
): Promise<Captured> {
  const { at, text } = edit.insertion;
  const anchor = {
    start: at,
    end: at,
    exact: '',
    prefix: page.bodyMd.slice(Math.max(0, at - QUOTE_CONTEXT_LENGTH), at),
    suffix: page.bodyMd.slice(at, at + QUOTE_CONTEXT_LENGTH),
  };
  const command = {
    command: 'propose_review_set' as const,
    requestId: edit.requestId,
    pageId: page.id,
    baseVersion: page.version,
    name: REVIEW_SET_NAME,
    changes: [{ kind: 'insertion' as const, anchor, text, note: null }],
  };
  const proposed = await proposeReviewSet(db, actor, command, write.traceId, write.at);
  if (!proposed.ok) return refusedAs(proposed.reason);
  if (proposed.reviewSetId === undefined) return { ok: false, reason: 'capture_no_anchor' };
  return { ok: true, outcome: 'review_set', reviewSetId: proposed.reviewSetId };
}

async function captureOnce(
  db: Database,
  actor: Principal,
  capture: Capture,
  write: Write,
): Promise<Captured> {
  const page = await readPage(db, actor, capture.pageId, write.at);
  if (page === null) return { ok: false, reason: 'page_not_found' };
  if (!can(actor, 'write', { kind: 'area', area: page.jdArea }, write.at)) {
    return { ok: false, reason: 'not_permitted' };
  }
  const insertion = insertionUnder(page.bodyMd, capture.heading, capture.line);
  const edit = { insertion, requestId: capture.requestId };
  return isGatedType(page.type)
    ? proposeGated(db, actor, page, edit, write)
    : appendOpen(db, actor, page, edit, write);
}

function lostRace(captured: Captured): boolean {
  return !captured.ok && captured.reason === 'stale_version';
}

export async function captureLine(
  db: Database,
  actor: Principal,
  capture: Capture,
  write: Write,
): Promise<Captured> {
  let captured = await captureOnce(db, actor, capture, write);
  for (let attempt = 1; attempt < CAPTURE_ATTEMPTS && lostRace(captured); attempt += 1) {
    captured = await captureOnce(db, actor, capture, write);
  }
  return captured;
}
