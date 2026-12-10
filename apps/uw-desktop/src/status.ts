import type { LocalClock } from '@uw/core/dates';
import type { SyncStatus } from '@uw/sync-client/status';
import { statusLine, statusViewLine, type StatusView } from '@uw/offline-ui/status-words';
import type { Asked } from './go-live.ts';
import { askBeforeLeavingHtml, goLiveHtml, statusActionHtml } from './status-action.tsx';

const backOnline: StatusView = { kind: 'reachable_dirty', at: 0, count: 0, action: 'go_live' };
const asks: ReadonlyMap<Asked, { readonly words: string; readonly discard: string }> = new Map([
  [
    'live',
    {
      words: 'Your unsaved text is lost if you go to the live page now.',
      discard: 'Discard and go live',
    },
  ],
  [
    'back',
    { words: 'Your unsaved text is lost if you go back now.', discard: 'Discard and go back' },
  ],
  [
    'leave',
    {
      words: 'Your unsaved text is lost if you leave this screen now.',
      discard: 'Discard and leave',
    },
  ],
]);
const ROLE = 'data-account-role';
const accountParts = 'button[popovertarget="account-menu"], #account-menu';

export type Paint = {
  readonly status: SyncStatus;
  readonly clock: LocalClock;
  readonly online: boolean;
  readonly back: boolean;
  readonly asking: Asked | null;
};

type Shown = { readonly words: string; readonly html: string };

async function shownOf(paint: Paint): Promise<Shown> {
  const ask = paint.asking === null ? undefined : asks.get(paint.asking);
  if (ask !== undefined) return { words: ask.words, html: await askBeforeLeavingHtml(ask.discard) };
  if (paint.back) {
    return {
      words: statusViewLine(backOnline, 'copy', paint.clock) ?? '',
      html: await goLiveHtml(),
    };
  }
  const action = await statusActionHtml(paint.status);
  const html = paint.online ? `${action} ${await goLiveHtml()}` : action;
  return { words: statusLine(paint.status, paint.clock), html };
}

export function markRole(document: Document, role: string): void {
  for (const part of document.querySelectorAll(accountParts)) {
    for (const shown of part.querySelectorAll('span, p')) {
      if (shown.children.length === 0 && shown.textContent === role) shown.setAttribute(ROLE, '');
    }
  }
}

export async function paintStatus(document: Document, paint: Paint): Promise<void> {
  const { words, html } = await shownOf(paint);
  for (const region of document.querySelectorAll('[data-sync-status]')) {
    const line = region.querySelector('[data-sync-line]');
    if (line !== null) line.textContent = words;
    const template = document.createElement('template');
    template.innerHTML = html;
    region.querySelector('[data-sync-action]')?.replaceChildren(template.content);
    region.removeAttribute('hidden');
  }
  const role = statusLine(paint.status, paint.clock);
  for (const shown of document.querySelectorAll(`[${ROLE}]`)) shown.textContent = role;
}
