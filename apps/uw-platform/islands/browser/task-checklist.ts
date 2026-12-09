import { reasonText } from '@uw/ui/components/text.ts';
import { answerOf, QUEUED_TEXT } from './command-form.ts';

type ChecklistDeps = {
  readonly fetch: typeof fetch;
  readonly uuid: () => string;
  readonly afterAccepted: () => void;
};

const BOXES = '[data-task-checklist] input[data-task-item]';
const WIRED = 'data-task-item-wired';

function enableItems(root: Document | Element): void {
  for (const box of root.querySelectorAll(`${BOXES}[disabled]:not([${WIRED}]):not([aria-busy])`)) {
    box.setAttribute(WIRED, '');
    box.removeAttribute('disabled');
  }
}

function said(list: Element, text: string): void {
  const region = list.querySelector('[data-task-checklist-outcome]');
  if (region !== null) region.textContent = text;
}

async function sent(box: HTMLInputElement, list: Element, deps: ChecklistDeps): Promise<string> {
  const body = {
    command: 'check_task_item',
    requestId: deps.uuid(),
    taskId: list.getAttribute('data-task-checklist') ?? '',
    item: Number(box.getAttribute('data-task-item')),
    checked: box.checked,
    revision: list.getAttribute('data-task-revision') ?? '',
  };
  const response = await deps
    .fetch('/api/collections/commands/check_task_item', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
    })
    .catch(() => null);
  const answer =
    response === null ? { status: 'error', reason: 'internal_error' } : await answerOf(response);
  return answer.status === 'error' ? answer.reason : answer.status;
}

const STALE = 'stale_version';
const CHANGED = 'Someone changed this checklist since it was shown. The current one is shown now.';

function outcomeText(outcome: string): string {
  if (outcome === 'accepted') return 'Saved';
  if (outcome === 'queued') return QUEUED_TEXT;
  return outcome === STALE ? CHANGED : reasonText(outcome);
}

async function onChange(box: HTMLInputElement, deps: ChecklistDeps): Promise<void> {
  const list = box.closest('[data-task-checklist]');
  if (list === null) return;
  box.setAttribute('aria-busy', 'true');
  box.disabled = true;
  const outcome = await sent(box, list, deps);
  said(list, outcomeText(outcome));
  box.removeAttribute('aria-busy');
  box.disabled = false;
  if (outcome !== 'accepted' && outcome !== 'queued') box.checked = !box.checked;
  if (outcome === 'accepted' || outcome === STALE) deps.afterAccepted();
}

export function wireTaskChecklist(document: Document, deps: ChecklistDeps): void {
  enableItems(document);
  document.addEventListener('change', (event) => {
    const target = event.target as Element | null;
    if (target?.matches(BOXES) === true) void onChange(target as HTMLInputElement, deps);
  });
  const view = document.defaultView;
  if (view === null || document.body === null) return;
  new view.MutationObserver(() => enableItems(document)).observe(document.body, {
    childList: true,
    subtree: true,
  });
}
