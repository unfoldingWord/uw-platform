import type { ReplicaStore } from '@uw/sync-client/store';
import { reasonText } from '@uw/ui/components/text.ts';
import { savedLocally, submitOffline, type Done } from '@uw/offline-ui/offline-submit';
import type { Outcome } from './hold-request.ts';
import type { Host, Work } from './host.ts';
import { fieldsOf, goBusy, setOutcome, settle } from './form-state.ts';
import type { Action } from './session.ts';
import { DESKTOP_ENDPOINT } from './screens/paths.ts';

export type FormDeps = {
  readonly window: Host;
  readonly work: Work;
  readonly store: ReplicaStore;
  readonly uuid: () => string;
  readonly now: () => Date;
  readonly actions: ReadonlyMap<string, Action>;
  readonly saved: (go: string | null) => Promise<void>;
  readonly redraw: () => Promise<void>;
  readonly repaint: () => Promise<void>;
  readonly go: (href: string) => Promise<void>;
  readonly hold: (work: () => Promise<void>) => Promise<void>;
};

const UNWIRED = "This does not work in this computer's copy. It works on the live platform.";
const formSelector = 'form[data-offline-command], form[data-command][data-endpoint]';

async function offlineOutcome(form: Element, deps: FormDeps): Promise<Outcome> {
  const submit = {
    command: form.getAttribute('data-offline-command') ?? '',
    endpoint: form.getAttribute('data-endpoint') ?? '',
    fields: fieldsOf(form),
  };
  const result: { done: Done } = { done: null };
  await deps.hold(async () => {
    result.done = await submitOffline(submit, deps.store, deps).catch(() => null);
  });
  if (savedLocally(result.done)) await deps.saved(form.getAttribute('data-go'));
  return { text: result.done ?? reasonText('malformed_command') };
}

function actionOutcome(form: Element, deps: FormDeps): Promise<Outcome> {
  const key = `${form.getAttribute('data-endpoint') ?? ''}/${form.getAttribute('data-command') ?? ''}`;
  const action = deps.actions.get(key);
  if (action === undefined) return Promise.resolve({ text: UNWIRED });
  return action(fieldsOf(form)).catch(() => ({ text: reasonText('internal_error') }));
}

async function shown(form: Element, outcome: Outcome, deps: FormDeps): Promise<void> {
  const id = form.id;
  if (outcome.redraw === true) await deps.redraw();
  const now = id === '' ? form : (deps.window.document.getElementById(id) ?? form);
  setOutcome(now, outcome.text);
  await deps.repaint();
}

async function onSubmit(form: Element, deps: FormDeps): Promise<void> {
  const quieted = goBusy(form);
  const offline = form.hasAttribute('data-offline-command');
  const outcome = await (offline ? offlineOutcome(form, deps) : actionOutcome(form, deps));
  settle(form, quieted);
  await shown(form, outcome, deps);
}

async function onAction(button: Element, deps: FormDeps): Promise<void> {
  const action = deps.actions.get(
    `${DESKTOP_ENDPOINT}/${button.getAttribute('data-desktop-action') ?? ''}`,
  );
  button.setAttribute('aria-disabled', 'true');
  const outcome = action === undefined ? { text: UNWIRED } : await action(new Map());
  button.removeAttribute('aria-disabled');
  if (outcome.redraw === true) await deps.redraw();
  await deps.repaint();
}

function searchOf(form: Element, deps: FormDeps): string | null {
  if ((form.getAttribute('method') ?? 'get').toLowerCase() !== 'get') return null;
  const url = new URL(form.getAttribute('action') ?? '', deps.window.location.href);
  url.search = new URLSearchParams([...fieldsOf(form)]).toString();
  return `${url.pathname}${url.search}`;
}

function onOtherForm(form: Element, deps: FormDeps): void {
  const href = searchOf(form, deps);
  if (href !== null) void deps.work.track(deps.go(href));
}

export function wireForms(deps: FormDeps): void {
  const { document } = deps.window;
  document.addEventListener('submit', (event) => {
    const target = event.target as Element | null;
    if (target?.getAttribute('method')?.toLowerCase() === 'dialog') return;
    event.preventDefault();
    const form = target?.closest?.(formSelector) ?? null;
    if (form === null) {
      if (target !== null) onOtherForm(target, deps);
      return;
    }
    if (form.hasAttribute('aria-busy')) return;
    void deps.work.track(onSubmit(form, deps));
  });
  document.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest?.('[data-desktop-action]') ?? null;
    if (button === null || button.getAttribute('aria-disabled') === 'true') return;
    event.preventDefault();
    void deps.work.track(onAction(button, deps));
  });
}
