import {
  acceptedOutcomeSchema,
  refusalSchema,
  type OutboxBase,
  type OutboxEndpoint,
  type OutboxEntry,
  type OutboxHeld,
  type SyncPage,
} from '@uw/contracts';
import { planOf, taskValue } from './conflict.ts';
import { postJson } from './http.ts';
import { latestEdit } from './page-text.ts';
import type { ReplicaStore } from './store.ts';

export const KEEP_SENT = 50;

type Body = OutboxEntry['body'];

export type Recording = {
  readonly endpoint: OutboxEndpoint;
  readonly command: string;
  readonly body: Body;
  readonly base: OutboxBase;
  readonly recordedAt: string;
  readonly after?: string;
};

export type ReplayDeps = {
  readonly fetch: typeof fetch;
  readonly store: ReplicaStore;
  readonly refresh: () => Promise<void>;
};

export type ReplayReport = {
  readonly sent: number;
  readonly held: number;
  readonly waiting: number;
  readonly stopped: 'offline' | 'signed_out' | null;
};

type Sent = 'sent' | 'stale' | 'waits' | 'offline' | 'signed_out' | { readonly held: OutboxHeld };

const replayable: ReadonlySet<string> = new Set(['waiting', 'sending']);
const finished = ['sent', 'discarded'] as const;

function textOf(body: Readonly<Record<string, unknown>>, field: string): string | null {
  const value = new Map(Object.entries(body)).get(field);
  return typeof value === 'string' ? value : null;
}

export function mayHaveReachedServer(entry: OutboxEntry): boolean {
  return entry.attempted !== false || entry.state === 'sending';
}

function madeFrom(entry: OutboxEntry, seen: OutboxBase): boolean {
  if (seen.kind !== 'page_edit') return false;
  return textOf(entry.body, 'title') === seen.title && textOf(entry.body, 'bodyMd') === seen.bodyMd;
}

async function pendingEdit(store: ReplicaStore, recording: Recording): Promise<OutboxEntry | null> {
  const pageId = textOf(recording.body, 'pageId');
  const { base } = recording;
  if (recording.command !== 'update_page' || recording.after !== undefined) return null;
  if (pageId === null || base.kind !== 'page_edit') return null;
  const latest = latestEdit(await store.listOutbox(), pageId);
  if (latest === null || !replayable.has(latest.state) || latest.base.kind !== 'page_edit') {
    return null;
  }
  return base.version <= latest.base.version && madeFrom(latest, base) ? latest : null;
}

function replacing(entry: OutboxEntry, recording: Recording): OutboxEntry {
  const expectedVersion = new Map(Object.entries(entry.body)).get('expectedVersion') ?? null;
  return { ...entry, body: { ...recording.body, requestId: entry.id, expectedVersion } };
}

function later(earlier: string, recordedAt: string): string {
  const next = Math.max(Date.parse(recordedAt), Date.parse(earlier) + 1);
  return new Date(next).toISOString();
}

function followUp(entry: OutboxEntry, recording: Recording): Recording {
  const { base } = entry;
  const title = textOf(entry.body, 'title');
  const bodyMd = textOf(entry.body, 'bodyMd');
  if (base.kind !== 'page_edit' || title === null || bodyMd === null) return recording;
  const version = base.version + 1;
  return {
    ...recording,
    body: { ...recording.body, expectedVersion: version },
    base: { ...base, version, title, bodyMd },
    recordedAt: later(entry.recordedAt, recording.recordedAt),
    after: entry.id,
  };
}

function fresh(recording: Recording): OutboxEntry {
  return {
    id: textOf(recording.body, 'requestId') ?? '',
    ...recording,
    state: 'waiting',
    held: null,
    attempted: false,
  };
}

async function folded(store: ReplicaStore, recording: Recording): Promise<OutboxEntry> {
  const earlier = await pendingEdit(store, recording);
  if (earlier === null) return fresh(recording);
  if (mayHaveReachedServer(earlier)) return fresh(followUp(earlier, recording));
  return replacing(earlier, recording);
}

export async function recordCommand(
  store: ReplicaStore,
  recording: Recording,
): Promise<OutboxEntry> {
  const entry = await folded(store, recording);
  await store.putOutbox(entry);
  return entry;
}

async function pageBase(
  store: ReplicaStore,
  body: Readonly<Record<string, unknown>>,
): Promise<OutboxBase | null> {
  const pageId = textOf(body, 'pageId');
  const row = pageId === null ? null : await store.getRow('pages', pageId);
  if (row === null) return { kind: 'none' };
  const expected = new Map(Object.entries(body)).get('expectedVersion');
  if (expected !== undefined && expected !== row.version) return null;
  return {
    kind: 'page_edit',
    pageId: row.id,
    version: row.version,
    title: row.title,
    bodyMd: row.bodyMd,
  };
}

async function taskBase(
  store: ReplicaStore,
  body: Readonly<Record<string, unknown>>,
): Promise<OutboxBase> {
  const taskId = textOf(body, 'rowId');
  const property = textOf(body, 'property');
  if (textOf(body, 'collection') !== 'tasks' || taskId === null || property === null) {
    return { kind: 'none' };
  }
  const expected = new Map(Object.entries(body));
  const row = await store.getRow('tasks', taskId);
  const value = expected.has('expectedValue')
    ? expected.get('expectedValue')
    : row === null
      ? undefined
      : taskValue(row, property);
  if (value === undefined) return { kind: 'none' };
  return { kind: 'task_property', taskId, property, value: JSON.parse(JSON.stringify(value)) };
}

export function baseFor(
  store: ReplicaStore,
  command: string,
  body: Readonly<Record<string, unknown>>,
): Promise<OutboxBase | null> {
  if (command === 'update_page') return pageBase(store, body);
  if (command === 'set_property') return taskBase(store, body);
  return Promise.resolve({ kind: 'none' });
}

async function sendOnce(deps: ReplayDeps, entry: OutboxEntry, body: unknown): Promise<Sent> {
  const answer = await postJson(deps.fetch, `${entry.endpoint}/${entry.command}`, body);
  if (answer.kind === 'network') return 'offline';
  if (answer.kind === 'signed_out') return 'signed_out';
  if (acceptedOutcomeSchema.safeParse(answer.body).success) return 'sent';
  const refusal = refusalSchema.safeParse(answer.body);
  if (!refusal.success)
    return answer.status >= 500 ? 'offline' : { held: { reason: 'internal_error' } };
  if (refusal.data.reason === 'stale_version' && entry.base.kind !== 'none') return 'stale';
  return { held: { reason: refusal.data.reason } };
}

async function attempt(deps: ReplayDeps, entry: OutboxEntry, refreshed: boolean): Promise<Sent> {
  const plan = await planOf(deps.store, entry);
  if (plan.kind === 'hold') return { held: plan.held };
  if (plan.kind === 'wait') return 'waits';
  await deps.store.putOutbox({ ...entry, state: 'sending', attempted: true });
  const sent = await sendOnce(deps, entry, plan.body);
  if (sent !== 'stale') return sent;
  if (refreshed) return { held: { reason: 'stale_version' } };
  await deps.refresh();
  return attempt(deps, entry, true);
}

function sameBody(one: OutboxEntry, other: OutboxEntry): boolean {
  return JSON.stringify(one.body) === JSON.stringify(other.body);
}

function laterText(sent: OutboxEntry, current: OutboxEntry): OutboxEntry {
  const requestId = crypto.randomUUID();
  const { endpoint, command, base, recordedAt } = current;
  const body = { ...current.body, requestId };
  return fresh(followUp(sent, { endpoint, command, body, base, recordedAt }));
}

async function settle(store: ReplicaStore, entry: OutboxEntry, sent: Sent): Promise<void> {
  const current = (await store.getOutbox(entry.id)) ?? entry;
  if (typeof sent === 'object') {
    await store.putOutbox({ ...current, state: 'held', held: sent.held });
    return;
  }
  const state = sent === 'sent' ? 'sent' : 'waiting';
  if (sameBody(current, entry)) {
    await store.putOutbox({ ...current, state, held: null });
    return;
  }
  await store.putOutbox({ ...entry, state, held: null, attempted: true });
  await store.putOutbox(laterText(entry, current));
}

async function trimFinished(store: ReplicaStore): Promise<void> {
  const outbox = await store.listOutbox();
  for (const state of finished) {
    const kept = outbox.filter((entry) => entry.state === state);
    for (const entry of kept.slice(0, Math.max(0, kept.length - KEEP_SENT))) {
      await store.deleteOutbox(entry.id);
    }
  }
}

export async function replay(deps: ReplayDeps): Promise<ReplayReport> {
  const due = (await deps.store.listOutbox()).filter((entry) => replayable.has(entry.state));
  let sent = 0;
  let held = 0;
  let stopped: ReplayReport['stopped'] = null;
  for (const listed of due) {
    const entry = await deps.store.getOutbox(listed.id);
    if (entry === null || !replayable.has(entry.state)) continue;
    await deps.store.putOutbox({ ...entry, state: 'sending' });
    const outcome = await attempt(deps, entry, false);
    await settle(deps.store, entry, outcome);
    if (outcome === 'offline' || outcome === 'signed_out' || outcome === 'stale') {
      stopped = outcome === 'signed_out' ? 'signed_out' : 'offline';
      break;
    }
    if (outcome === 'sent') sent += 1;
    else if (outcome !== 'waits') held += 1;
  }
  await trimFinished(deps.store);
  return { sent, held, waiting: due.length - sent - held, stopped };
}

async function change(
  store: ReplicaStore,
  id: string,
  edit: (entry: OutboxEntry) => OutboxEntry,
): Promise<OutboxEntry | null> {
  const entry = await store.getOutbox(id);
  if (entry === null) return null;
  const changed = edit(entry);
  await store.putOutbox(changed);
  return changed;
}

export function discardEntry(store: ReplicaStore, id: string): Promise<OutboxEntry | null> {
  return change(store, id, (entry) => ({ ...entry, state: 'discarded', held: null }));
}

function retried(entry: OutboxEntry): OutboxEntry {
  const theirs = entry.held?.theirs;
  const waiting: OutboxEntry = { ...entry, state: 'waiting', held: null };
  if (entry.base.kind !== 'task_property' || theirs === undefined || !('value' in theirs)) {
    return waiting;
  }
  return { ...waiting, base: { ...entry.base, value: theirs.value } };
}

export function retryEntry(store: ReplicaStore, id: string): Promise<OutboxEntry | null> {
  return change(store, id, retried);
}

type Chosen = { readonly title: string; readonly bodyMd: string };

function unlinked(entry: OutboxEntry): OutboxEntry {
  const copy = { ...entry };
  delete copy.after;
  return copy;
}

function resolved(entry: OutboxEntry, row: SyncPage | null, chosen: Chosen): OutboxEntry {
  const theirs = entry.held?.theirs;
  if (entry.base.kind !== 'page_edit' || theirs === undefined || !('version' in theirs)) {
    return entry;
  }
  if (row === null) return entry;
  return {
    ...unlinked(entry),
    body: {
      ...entry.body,
      expectedVersion: theirs.version,
      slug: row.slug,
      parentId: row.parentId,
      frontmatter: row.frontmatter,
      status: row.status,
      ...chosen,
    },
    base: { ...entry.base, ...theirs },
    state: 'waiting',
    held: null,
  };
}

async function requeued(
  store: ReplicaStore,
  entry: OutboxEntry,
  changed: OutboxEntry,
): Promise<OutboxEntry> {
  const requestId = crypto.randomUUID();
  const next: OutboxEntry = {
    ...changed,
    id: requestId,
    body: { ...changed.body, requestId },
    attempted: false,
  };
  await store.putOutbox({ ...entry, state: 'discarded', held: null });
  await store.putOutbox(next);
  return next;
}

export async function resolvePageConflict(
  store: ReplicaStore,
  id: string,
  chosen: Chosen,
): Promise<OutboxEntry | null> {
  const entry = await store.getOutbox(id);
  if (entry === null) return null;
  const row =
    entry.base.kind === 'page_edit' ? await store.getRow('pages', entry.base.pageId) : null;
  const changed = resolved(entry, row, chosen);
  if (changed === entry || !mayHaveReachedServer(entry)) {
    await store.putOutbox(changed);
    return changed;
  }
  return requeued(store, entry, changed);
}
