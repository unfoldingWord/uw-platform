import { statusViewSchema } from '@uw/offline-ui/status-words';
import { DESKTOP_STATUS_EVENT } from './sync-status.ts';

export const HELD_OFFLINE_TEXT =
  'Offline. Nothing was sent, and your text is still here. Save again when you are back online.';

const HELD = 'data-desktop-held';
const OWN_NOTE = 'note';
const OUTCOME = 'outcome';

function noteIn(form: Element): Element {
  const outcome = form.querySelector('[data-outcome]');
  if (outcome !== null) {
    outcome.setAttribute(HELD, OUTCOME);
    return outcome;
  }
  const kept = form.querySelector(`[${HELD}="${OWN_NOTE}"]`);
  if (kept !== null) return kept;
  const note = form.ownerDocument.createElement('p');
  note.setAttribute(HELD, OWN_NOTE);
  note.setAttribute('role', 'status');
  form.append(note);
  return note;
}

function release(document: Document): void {
  for (const held of document.querySelectorAll(`[${HELD}]`)) {
    if (held.getAttribute(HELD) === OWN_NOTE) {
      held.remove();
      continue;
    }
    held.textContent = '';
    held.removeAttribute(HELD);
  }
}

function sendsWrite(target: EventTarget | null): target is HTMLFormElement {
  const form = target as HTMLFormElement | null;
  return form?.tagName === 'FORM' && form.method !== 'get';
}

function hold(event: Event): void {
  const form = event.target;
  if (!sendsWrite(form)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  noteIn(form).textContent = HELD_OFFLINE_TEXT;
}

export function wireDesktopGuard(view: Window): void {
  let offline = false;
  view.addEventListener(DESKTOP_STATUS_EVENT, (event) => {
    const status = statusViewSchema.safeParse((event as CustomEvent<unknown>).detail);
    if (!status.success) return;
    offline = status.data.kind === 'offline_live';
    if (!offline) release(view.document);
  });
  view.addEventListener(
    'submit',
    (event) => {
      if (offline) hold(event);
    },
    { capture: true },
  );
}
