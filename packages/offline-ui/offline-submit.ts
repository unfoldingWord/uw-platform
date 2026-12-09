import { discardEntry, resolvePageConflict, retryEntry } from '@uw/sync-client/outbox';
import type { ReplicaStore } from '@uw/sync-client/store';
import { queueCommand, queueTarget, type PageSeen, type QueueTarget } from './command-core.ts';
import { offlineBodies, pageSeen, type Body, type Fields } from './offline-bodies.ts';

export const QUEUED_TEXT = 'Saved on this device. It is sent when you are back online.';
export const NEEDS_CONNECTION_TEXT =
  'This needs a connection. Nothing was saved on this device, so try again when you are back online.';
export const NOTHING_CHANGED = 'Nothing changed, so nothing was saved.';

const SAVED_VERSION = 'Saved this version. It is sent when you are back online.';

export type OfflineSubmit = {
  readonly command: string;
  readonly endpoint: string;
  readonly fields: Fields;
};

export type SubmitDeps = {
  readonly uuid: () => string;
  readonly now: () => Date;
};

export type Done = string | null;
type Local = (store: ReplicaStore, fields: Fields) => Promise<Done>;

const locals: ReadonlyMap<string, Local> = new Map<string, Local>([
  [
    'save_version',
    async (store, fields) => {
      const chosen = { title: fields.get('title') ?? '', bodyMd: fields.get('bodyMd') ?? '' };
      const saved = await resolvePageConflict(store, fields.get('entryId') ?? '', chosen);
      return saved?.state === 'waiting' ? SAVED_VERSION : null;
    },
  ],
  [
    'discard_entry',
    async (store, fields) =>
      (await discardEntry(store, fields.get('entryId') ?? '')) ? 'Discarded' : null,
  ],
  [
    'retry_entry',
    async (store, fields) =>
      (await retryEntry(store, fields.get('entryId') ?? '')) ? 'Waiting to send again' : null,
  ],
]);

async function queueAll(
  store: ReplicaStore,
  target: QueueTarget,
  bodies: readonly Body[],
  seen: PageSeen | undefined,
  now: Date,
): Promise<Done> {
  for (const body of bodies) {
    const queued = await queueCommand(store, target, JSON.stringify(body), now, seen);
    if (queued === null) return null;
    if (queued.status === 'needs_connection') return NEEDS_CONNECTION_TEXT;
  }
  return QUEUED_TEXT;
}

async function recorded(
  submit: OfflineSubmit,
  store: ReplicaStore,
  deps: SubmitDeps,
): Promise<Done> {
  const { command, fields } = submit;
  const target = queueTarget(`${submit.endpoint}/${command}`);
  const bodies = target === null ? null : await offlineBodies(command, fields, store, deps.uuid);
  if (target === null || bodies === null) return null;
  if (bodies.length === 0) return NOTHING_CHANGED;
  const seen = command === 'update_page' ? (pageSeen(fields) ?? undefined) : undefined;
  return queueAll(store, target, bodies, seen, deps.now());
}

export function submitOffline(
  submit: OfflineSubmit,
  store: ReplicaStore,
  deps: SubmitDeps,
): Promise<Done> {
  const local = locals.get(submit.command);
  if (local !== undefined) return local(store, submit.fields);
  return recorded(submit, store, deps);
}

export function savedLocally(done: Done): boolean {
  return done !== null && done !== NEEDS_CONNECTION_TEXT && done !== NOTHING_CHANGED;
}
