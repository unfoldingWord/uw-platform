import type { SyncStatus } from '@uw/sync-client/status';
import { statusLine } from '@uw/offline-ui/status-words';
import { statusActionHtml } from './status-action.tsx';

export async function paintStatus(document: Document, status: SyncStatus): Promise<void> {
  const html = await statusActionHtml(status);
  for (const region of document.querySelectorAll('[data-sync-status]')) {
    const line = region.querySelector('[data-sync-line]');
    if (line !== null) line.textContent = statusLine(status);
    const template = document.createElement('template');
    template.innerHTML = html;
    region.querySelector('[data-sync-action]')?.replaceChildren(template.content);
    region.removeAttribute('hidden');
  }
}
