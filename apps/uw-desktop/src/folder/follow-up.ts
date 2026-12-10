import {
  createPageCommandSchema,
  updatePageCommandSchema,
  type OutboxBase,
  type OutboxEntry,
} from '@uw/contracts';
import { mayKeepOffline } from '@uw/offline-ui/offline-eligible';
import { recordCommand } from '@uw/sync-client/outbox';
import type { ReplicaStore } from '@uw/sync-client/store';
import { z } from 'zod';
import type { Change, EditDeps, Saved } from './edits.ts';

type PageBase = Extract<OutboxBase, { kind: 'page_edit' }>;
type Kept = {
  readonly slug: string;
  readonly parentId: string | null;
  readonly frontmatter: Readonly<Record<string, unknown>>;
  readonly status: string;
};
type Outcome = { readonly base: PageBase; readonly kept: Kept };

const bodySchema = z.record(z.string(), z.json());

function outcomeOf(entry: OutboxEntry): Outcome | null {
  const create = createPageCommandSchema.safeParse(entry.body);
  const update = updatePageCommandSchema.safeParse(entry.body);
  const command = create.success ? create.data : update.success ? update.data : null;
  if (command === null) return null;
  const version = update.success ? update.data.expectedVersion + 1 : 1;
  const { pageId, title, bodyMd, slug, parentId, frontmatter, status } = command;
  return {
    base: { kind: 'page_edit', pageId, version, title, bodyMd },
    kept: { slug, parentId, frontmatter, status },
  };
}

function after(earlier: string, now: Date): string {
  const next = Math.max(now.getTime(), Date.parse(earlier) + 1);
  return new Date(next).toISOString();
}

async function eligible(
  store: ReplicaStore,
  entry: OutboxEntry,
  body: Readonly<Record<string, unknown>>,
  exists: boolean,
): Promise<boolean> {
  if (exists) return mayKeepOffline(store, 'update_page', body);
  return entry.command === 'create_page' && mayKeepOffline(store, 'create_page', entry.body);
}

export async function queueAfter(
  store: ReplicaStore,
  entry: OutboxEntry,
  change: Change,
  deps: EditDeps,
): Promise<Saved> {
  const outcome = outcomeOf(entry);
  if (outcome === null) return 'invalid';
  const { base } = outcome;
  const row = await store.getRow('pages', base.pageId);
  const kept: Kept = row ?? outcome.kept;
  const fields = { slug: kept.slug, parentId: kept.parentId, frontmatter: kept.frontmatter };
  const requestId = deps.uuid();
  const command = { command: 'update_page', requestId, pageId: base.pageId };
  const body = bodySchema.safeParse({
    ...command,
    expectedVersion: base.version,
    ...fields,
    status: kept.status,
    ...change,
  });
  if (!body.success || !updatePageCommandSchema.safeParse(body.data).success) return 'invalid';
  if (!(await eligible(store, entry, body.data, row !== null))) return 'needs_connection';
  await recordCommand(store, {
    endpoint: '/api/pages/commands',
    command: 'update_page',
    body: body.data,
    base,
    recordedAt: after(entry.recordedAt, deps.now()),
    after: entry.id,
  });
  return 'queued';
}
