import type { OutboxBase, OutboxEntry, OutboxHeld, SyncPage, SyncTask } from '@uw/contracts';
import { proposeMerge } from './merge.ts';
import { fieldOf, type ReplicaStore } from './store.ts';

export type Plan =
  | { readonly kind: 'send'; readonly body: Readonly<Record<string, unknown>> }
  | { readonly kind: 'hold'; readonly held: OutboxHeld }
  | { readonly kind: 'wait' };

type PageBase = Extract<OutboxBase, { kind: 'page_edit' }>;
type TaskBase = Extract<OutboxBase, { kind: 'task_property' }>;

const taskFields: ReadonlyMap<string, string> = new Map([
  ['title', 'title'],
  ['status', 'status'],
  ['assignees', 'assignees'],
  ['priority', 'priority'],
  ['due', 'due'],
  ['tags', 'tags'],
  ['description', 'description'],
  ['area', 'jdArea'],
  ['project', 'pageId'],
]);

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
}

function textIn(body: Readonly<Record<string, unknown>>, field: string, fallback: string): string {
  const value = new Map(Object.entries(body)).get(field);
  return typeof value === 'string' ? value : fallback;
}

export function taskValue(row: SyncTask, property: string): unknown {
  const field = taskFields.get(property);
  return field === undefined ? undefined : fieldOf(row, field);
}

function clashes(base: string, mine: string, theirs: string): boolean {
  return mine !== base && theirs !== base && mine !== theirs;
}

function pageConflict(base: PageBase, row: SyncPage, mineBody: string): OutboxHeld {
  const proposal = proposeMerge(base.bodyMd, mineBody, row.bodyMd);
  const theirs = { version: row.version, title: row.title, bodyMd: row.bodyMd };
  return proposal === null
    ? { reason: 'conflict', theirs }
    : { reason: 'conflict', theirs, proposal };
}

function planPage(entry: OutboxEntry, base: PageBase, row: SyncPage | null): Plan {
  if (row === null || row.version <= base.version) return { kind: 'send', body: entry.body };
  const title = textIn(entry.body, 'title', base.title);
  const bodyMd = textIn(entry.body, 'bodyMd', base.bodyMd);
  if (clashes(base.title, title, row.title) || clashes(base.bodyMd, bodyMd, row.bodyMd)) {
    return { kind: 'hold', held: pageConflict(base, row, bodyMd) };
  }
  return {
    kind: 'send',
    body: {
      ...entry.body,
      expectedVersion: row.version,
      slug: row.slug,
      parentId: row.parentId,
      frontmatter: row.frontmatter,
      status: row.status,
      title: title === base.title ? row.title : title,
      bodyMd: bodyMd === base.bodyMd ? row.bodyMd : bodyMd,
    },
  };
}

function planTask(entry: OutboxEntry, base: TaskBase, row: SyncTask | null): Plan {
  const current = row === null ? undefined : taskValue(row, base.property);
  const guarded = { kind: 'send' as const, body: { ...entry.body, expectedValue: base.value } };
  if (current === undefined) return guarded;
  const mine = new Map(Object.entries(entry.body)).get('value');
  if (same(current, base.value) || same(current, mine)) return guarded;
  return {
    kind: 'hold',
    held: { reason: 'conflict', theirs: { value: JSON.parse(JSON.stringify(current)) } },
  };
}

async function assumed(store: ReplicaStore, entry: OutboxEntry): Promise<OutboxEntry> {
  if (entry.after === undefined) return entry;
  const earlier = await store.getOutbox(entry.after);
  if (earlier === null || earlier.state === 'sent' || earlier.command !== 'update_page') {
    return entry;
  }
  const before = (await assumed(store, earlier)).base;
  if (before.kind !== 'page_edit') return entry;
  return { ...entry, base: before, body: { ...entry.body, expectedVersion: before.version } };
}

async function refusedBefore(store: ReplicaStore, entry: OutboxEntry): Promise<boolean> {
  if (entry.after === undefined) return false;
  const earlier = await store.getOutbox(entry.after);
  return earlier?.state === 'held' && earlier.held?.reason !== 'conflict';
}

export async function planOf(store: ReplicaStore, recorded: OutboxEntry): Promise<Plan> {
  if (await refusedBefore(store, recorded)) return { kind: 'wait' };
  const entry = await assumed(store, recorded);
  const base = entry.base;
  if (base.kind === 'page_edit') {
    return planPage(entry, base, await store.getRow('pages', base.pageId));
  }
  if (base.kind === 'task_property') {
    return planTask(entry, base, await store.getRow('tasks', base.taskId));
  }
  return { kind: 'send', body: entry.body };
}
