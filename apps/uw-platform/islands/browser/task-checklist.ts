import { reasonText } from '@uw/ui/components/text.ts';
import { answerOf } from './command-form.ts';

type ChecklistDeps = {
  readonly fetch: typeof fetch;
  readonly uuid: () => string;
  readonly afterAccepted: () => void;
};

const BOXES = '[data-task-checklist] input[data-task-item]';

function enableItems(root: Document | Element): void {
  for (const box of root.querySelectorAll(`${BOXES}[disabled]`)) box.removeAttribute('disabled');
}

function said(list: Element, text: string): void {
  const region = list.querySelector('[data-task-checklist-outcome]');
  if (region !== null) region.textContent = text;
}

async function sent(box: HTMLInputElement, list: Element, deps: ChecklistDeps): Promise<boolean> {
  const body = {
    command: 'check_task_item',
    requestId: deps.uuid(),
    taskId: list.getAttribute('data-task-checklist') ?? '',
    item: Number(box.getAttribute('data-task-item')),
    checked: box.checked,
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
  said(list, answer.status === 'accepted' ? 'Saved' : reasonText(answer.reason));
  return answer.status === 'accepted';
}

async function onChange(box: HTMLInputElement, deps: ChecklistDeps): Promise<void> {
  const list = box.closest('[data-task-checklist]');
  if (list === null) return;
  box.setAttribute('aria-busy', 'true');
  box.disabled = true;
  const accepted = await sent(box, list, deps);
  box.removeAttribute('aria-busy');
  box.disabled = false;
  if (!accepted) box.checked = !box.checked;
  if (accepted) deps.afterAccepted();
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
