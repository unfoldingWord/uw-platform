import {
  areaOfCategory,
  createPageCommandSchema,
  jdCategorySchema,
  slugSchema,
  updatePageCommandSchema,
  type OutboxEntry,
} from '@uw/contracts';
import { queueCommand, type PageSeen, type QueueTarget } from '@uw/offline-ui/command-core';
import { mayKeepOffline } from '@uw/offline-ui/offline-eligible';
import { byRecordedAt, type ReplicaStore } from '@uw/sync-client/store';

export type Change = { readonly title: string; readonly bodyMd: string };
export type Saved = 'queued' | 'needs_connection' | 'invalid' | 'retry';
export type EditDeps = { readonly uuid: () => string; readonly now: () => Date };

export type Draft = {
  readonly area: string;
  readonly slug: string;
  readonly category: string;
  readonly change: Change;
};

const DRAFT_TYPE = 'knowledge';
const target = (command: string): QueueTarget => ({ endpoint: '/api/pages/commands', command });

async function queued(
  store: ReplicaStore,
  command: string,
  body: Readonly<Record<string, unknown>>,
  deps: EditDeps & { readonly seen?: PageSeen | undefined },
): Promise<Saved> {
  const text = JSON.stringify(body);
  const done = await queueCommand(store, target(command), text, deps.now(), deps.seen);
  if (done === null) return 'invalid';
  return done.status === 'queued' ? 'queued' : 'needs_connection';
}

function sentText(entry: OutboxEntry, pageId: string, version: number): Change | null {
  if (entry.state !== 'sent' || entry.base.kind !== 'page_edit') return null;
  if (entry.base.pageId !== pageId || entry.base.version !== version) return null;
  const body = updatePageCommandSchema.safeParse(entry.body);
  return body.success ? { title: body.data.title, bodyMd: body.data.bodyMd } : null;
}

async function seenAfterSent(
  store: ReplicaStore,
  pageId: string,
  version: number,
): Promise<PageSeen | undefined> {
  const entries = [...(await store.listOutbox())].sort(byRecordedAt).reverse();
  for (const entry of entries) {
    const sent = sentText(entry, pageId, version);
    if (sent !== null) return { kind: 'page_edit', pageId, version, ...sent };
  }
  return undefined;
}

export async function queueEdit(
  store: ReplicaStore,
  pageId: string,
  change: Change,
  deps: EditDeps,
): Promise<Saved> {
  const row = await store.getRow('pages', pageId);
  if (row === null) return 'invalid';
  const body = {
    command: 'update_page',
    requestId: deps.uuid(),
    pageId: row.id,
    expectedVersion: row.version,
    slug: row.slug,
    title: change.title,
    parentId: row.parentId,
    frontmatter: row.frontmatter,
    bodyMd: change.bodyMd,
    status: row.status,
  };
  const seen = await seenAfterSent(store, row.id, row.version);
  return queued(store, 'update_page', body, { ...deps, seen });
}

export async function replaceEntry(
  store: ReplicaStore,
  entry: OutboxEntry,
  change: Change,
): Promise<Saved> {
  const body = { ...entry.body, title: change.title, bodyMd: change.bodyMd };
  const schema =
    entry.command === 'create_page' ? createPageCommandSchema : updatePageCommandSchema;
  if (!schema.safeParse(body).success) return 'invalid';
  if (!(await mayKeepOffline(store, entry.command, body))) return 'needs_connection';
  const current = await store.getOutbox(entry.id);
  if (current?.state !== 'waiting') return 'retry';
  await store.putOutbox({ ...current, body });
  return 'queued';
}

export function validSlug(slug: string): boolean {
  return slugSchema.safeParse(slug).success;
}

export function categoryIn(area: string, value: unknown): string | null {
  const text = typeof value === 'number' ? String(value) : value;
  const category = jdCategorySchema.safeParse(text);
  return category.success && areaOfCategory(category.data) === area ? category.data : null;
}

export async function queueDraft(
  store: ReplicaStore,
  draft: Draft,
  deps: EditDeps,
): Promise<{ readonly saved: Saved; readonly pageId: string }> {
  const pageId = deps.uuid();
  const body = {
    command: 'create_page',
    requestId: deps.uuid(),
    pageId,
    type: DRAFT_TYPE,
    jdArea: draft.area,
    slug: draft.slug,
    title: draft.change.title,
    parentId: null,
    frontmatter: { jd_category: draft.category },
    bodyMd: draft.change.bodyMd,
    status: 'draft',
  };
  return { saved: await queued(store, 'create_page', body, deps), pageId };
}
