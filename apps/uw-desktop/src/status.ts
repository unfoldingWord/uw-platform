import type { LocalClock } from '@uw/core/dates';
import type { SyncStatus } from '@uw/sync-client/status';
import { statusLine, statusViewLine, type StatusView } from '@uw/offline-ui/status-words';
import { goLiveHtml, statusActionHtml } from './status-action.tsx';

const backOnline: StatusView = { kind: 'reachable_dirty', at: 0, count: 0, action: 'go_live' };

export async function paintStatus(
  document: Document,
  status: SyncStatus,
  clock: LocalClock,
  reachable = false,
): Promise<void> {
  const html = reachable ? await goLiveHtml() : await statusActionHtml(status);
  const words = reachable ? statusViewLine(backOnline, 'copy', clock) : statusLine(status, clock);
  for (const region of document.querySelectorAll('[data-sync-status]')) {
    const line = region.querySelector('[data-sync-line]');
    if (line !== null) line.textContent = words;
    const template = document.createElement('template');
    template.innerHTML = html;
    region.querySelector('[data-sync-action]')?.replaceChildren(template.content);
    region.removeAttribute('hidden');
  }
}
