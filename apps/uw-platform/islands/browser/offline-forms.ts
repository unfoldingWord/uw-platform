import type { ReplicaStore } from '@uw/sync-client/store';
import { reasonText } from '@uw/ui/components/text.ts';
import type { Fields } from '@uw/offline-ui/offline-bodies';
import {
  NEEDS_CONNECTION_TEXT,
  savedLocally,
  submitOffline,
  type Done,
} from '@uw/offline-ui/offline-submit';
import { goBusy, setOutcome, settle } from './command-form.ts';

export { NOTHING_CHANGED } from '@uw/offline-ui/offline-submit';

export type OfflineFormDeps = {
  readonly store: () => Promise<ReplicaStore>;
  readonly uuid: () => string;
  readonly now: () => Date;
  readonly post: (message: { readonly type: 'sync' }) => void;
  readonly go: (href: string) => void;
};

function fieldsOf(form: HTMLFormElement): Fields {
  const named = [...form.querySelectorAll('input[name], textarea[name], select[name]')];
  return new Map(
    named.map((control) => [
      control.getAttribute('name') ?? '',
      (control as Element & { readonly value: string }).value,
    ]),
  );
}

async function act(form: HTMLFormElement, deps: OfflineFormDeps): Promise<Done> {
  const submit = {
    command: form.getAttribute('data-offline-command') ?? '',
    endpoint: form.getAttribute('data-endpoint') ?? '',
    fields: fieldsOf(form),
  };
  return submitOffline(submit, await deps.store(), deps);
}

function after(form: Element, done: Done, deps: OfflineFormDeps): void {
  if (!savedLocally(done)) return;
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
