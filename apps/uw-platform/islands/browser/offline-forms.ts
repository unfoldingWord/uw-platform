import { discardEntry, resolvePageConflict, retryEntry } from '@uw/sync-client/outbox';
import type { ReplicaStore } from '@uw/sync-client/store';
import { reasonText } from '@uw/ui/components/text.ts';
import {
  queueCommand,
  queueTarget,
  type PageSeen,
  type QueueTarget,
} from '../worker/command-core.ts';
import { goBusy, NEEDS_CONNECTION_TEXT, QUEUED_TEXT, setOutcome, settle } from './command-form.ts';
import { offlineBodies, pageSeen, type Body, type Fields } from './offline-bodies.ts';

export type OfflineFormDeps = {
  readonly store: () => Promise<ReplicaStore>;
  readonly uuid: () => string;
  readonly now: () => Date;
  readonly post: (message: { readonly type: 'sync' }) => void;
  readonly go: (href: string) => void;
};

type Done = string | null;
type Local = (store: ReplicaStore, fields: Fields) => Promise<Done>;

const SAVED_VERSION = 'Saved this version. It is sent when you are back online.';
export const NOTHING_CHANGED = 'Nothing changed, so nothing was saved.';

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

function fieldsOf(form: HTMLFormElement): Fields {
  const named = [...form.querySelectorAll('input[name], textarea[name], select[name]')];
  return new Map(
    named.map((control) => [
      control.getAttribute('name') ?? '',
      (control as Element & { readonly value: string }).value,
    ]),
  );
}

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
  form: HTMLFormElement,
  command: string,
  store: ReplicaStore,
  deps: OfflineFormDeps,
): Promise<Done> {
  const target = queueTarget(`${form.getAttribute('data-endpoint') ?? ''}/${command}`);
  const fields = fieldsOf(form);
  const bodies = target === null ? null : await offlineBodies(command, fields, store, deps.uuid);
  if (target === null || bodies === null) return null;
  if (bodies.length === 0) return NOTHING_CHANGED;
  const seen = command === 'update_page' ? (pageSeen(fields) ?? undefined) : undefined;
  return queueAll(store, target, bodies, seen, deps.now());
}

async function act(form: HTMLFormElement, deps: OfflineFormDeps): Promise<Done> {
  const command = form.getAttribute('data-offline-command') ?? '';
  const store = await deps.store();
  const local = locals.get(command);
  if (local !== undefined) return local(store, fieldsOf(form));
  return recorded(form, command, store, deps);
}

function after(form: Element, done: Done, deps: OfflineFormDeps): void {
  if (done === null || done === NEEDS_CONNECTION_TEXT || done === NOTHING_CHANGED) return;
  deps.post({ type: 'sync' });
  const go = form.getAttribute('data-go');
  if (go !== null) deps.go(go);
}

async function onSubmit(event: Event, deps: OfflineFormDeps): Promise<void> {
  const form = (event.target as Element | null)?.closest?.('form[data-offline-command]') ?? null;
  if (form === null) return;
  event.preventDefault();
  if (form.hasAttribute('aria-busy')) return;
  const quieted = goBusy(form as HTMLFormElement);
  const done = await act(form as HTMLFormElement, deps).catch(() => null);
  setOutcome(form as HTMLFormElement, done ?? reasonText('malformed_command'));
  settle(form as HTMLFormElement, quieted, done !== null && done !== NEEDS_CONNECTION_TEXT);
  after(form, done, deps);
}

export function wireOfflineForms(root: Document, deps: OfflineFormDeps): void {
  root.addEventListener('submit', (event) => void onSubmit(event, deps));
}
