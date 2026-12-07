import { reasonText } from '@uw/ui/components/text.ts';
import { answerOf } from './command-form.ts';

type FilesDeps = {
  readonly fetch: typeof fetch;
  readonly uuid: () => string;
  readonly confirm: (question: string) => boolean;
  readonly afterAccepted: () => void;
};

const AREA = '[data-task-files]';

const refusalWords: ReadonlyMap<string, string> = new Map([
  ['file_type_not_allowed', 'this kind of file cannot be stored here'],
  ['file_too_large', 'the file is larger than 20 MB'],
  ['not_wired', 'file storage is not set up yet'],
  ['not_permitted', 'you cannot change this task'],
]);

function revealIn(root: Document | Element): void {
  for (const control of root.querySelectorAll(`${AREA} [data-needs-script][hidden]`)) {
    control.removeAttribute('hidden');
  }
}

function say(area: Element, words: string): void {
  const status = area.querySelector('[data-task-files-status]');
  if (status !== null) status.textContent = words;
}

function filesPath(area: Element, fileId: string): string {
  const task = encodeURIComponent(area.getAttribute('data-task-files') ?? '');
  return `/api/collections/tasks/rows/${task}/files/${encodeURIComponent(fileId)}`;
}

async function sent(request: Promise<Response>): Promise<string | null> {
  const response = await request.catch(() => null);
  if (response === null) return 'internal_error';
  const answer = await answerOf(response);
  return answer.status === 'accepted' ? null : answer.reason;
}

function words(reason: string): string {
  return refusalWords.get(reason) ?? reasonText(reason).toLowerCase();
}

async function upload(area: Element, input: HTMLInputElement, deps: FilesDeps): Promise<void> {
  const file = input.files?.[0];
  if (file === undefined) return;
  say(area, `Adding ${file.name}`);
  const url = `${filesPath(area, deps.uuid())}?name=${encodeURIComponent(file.name)}`;
  const init = { method: 'PUT', headers: { 'content-type': file.type }, body: file };
  const refused = await sent(deps.fetch(url, init));
  input.value = '';
  say(area, refused === null ? `Added ${file.name}` : `Not added: ${words(refused)}.`);
  if (refused === null) deps.afterAccepted();
}

async function remove(area: Element, button: Element, deps: FilesDeps): Promise<void> {
  const fileId = button.getAttribute('data-task-file-remove') ?? '';
  const name = button.getAttribute('aria-label') ?? 'Remove this file';
  if (!deps.confirm(`${name}? This cannot be undone.`)) return;
  button.setAttribute('aria-disabled', 'true');
  const init = { method: 'DELETE', headers: { accept: 'application/json' } };
  const refused = await sent(deps.fetch(filesPath(area, fileId), init));
  button.removeAttribute('aria-disabled');
  say(area, refused === null ? 'Removed' : `Not removed: ${words(refused)}.`);
  if (refused === null) deps.afterAccepted();
}

export function wireTaskFiles(document: Document, deps: FilesDeps): void {
  revealIn(document);
  document.addEventListener('change', (event) => {
    const input = event.target as HTMLInputElement | null;
    const area = input?.closest?.(AREA) ?? null;
    if (input === null || area === null || !input.hasAttribute('data-task-file-input')) return;
    void upload(area, input, deps);
  });
  document.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest?.('[data-task-file-remove]') ?? null;
    const area = button?.closest(AREA) ?? null;
    if (button === null || area === null || button.getAttribute('aria-disabled') === 'true') return;
    event.preventDefault();
    void remove(area, button, deps);
  });
  const view = document.defaultView;
  if (view === null || document.body === null) return;
  new view.MutationObserver(() => revealIn(document)).observe(document.body, {
    childList: true,
    subtree: true,
  });
}
