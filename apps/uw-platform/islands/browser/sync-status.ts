import { refusedReasons, type SyncStatus } from '@uw/sync-client/status';
import { z } from 'zod';
import { statusLine } from '@uw/offline-ui/status-words';

export const SYNC_EVERY_MS = 300_000;

export type StatusDeps = {
  readonly post: (message: { readonly type: 'sync' | 'status' }) => void;
  readonly listen: (handle: (data: unknown) => void) => void;
  readonly online: (run: () => void) => void;
  readonly every: (ms: number, run: () => void) => void;
  readonly visible: () => boolean;
  readonly persist: () => void;
};

const count = z.number().int().min(0);

const statusSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('revoked') }),
  z.strictObject({ kind: z.literal('update_needed') }),
  z.strictObject({ kind: z.literal('refused'), reason: z.enum(refusedReasons) }),
  z.strictObject({ kind: z.literal('check_owner') }),
  z.strictObject({ kind: z.literal('erased') }),
  z.strictObject({ kind: z.literal('sign_in') }),
  z.strictObject({ kind: z.literal('erase_soon'), daysLeft: count }),
  z.strictObject({ kind: z.literal('needs_you'), held: count }),
  z.strictObject({ kind: z.literal('syncing') }),
  z.strictObject({ kind: z.literal('offline'), waiting: count }),
  z.strictObject({ kind: z.literal('not_synced') }),
  z.strictObject({ kind: z.literal('up_to_date'), at: z.iso.datetime() }),
]);

const messageSchema = z.object({ type: z.literal('sync-status'), status: statusSchema });

const actions: ReadonlyMap<SyncStatus['kind'], string> = new Map([
  ['needs_you', '[data-sync-needs]'],
  ['sign_in', '[data-sync-sign-in]'],
  ['revoked', '[data-sync-sign-out]'],
]);

function actionOf(region: Element, status: SyncStatus): Node | null {
  const selector = actions.get(status.kind);
  const template = selector === undefined ? null : region.querySelector(selector);
  if (template === null || !('content' in template)) return null;
  return (template.content as DocumentFragment).cloneNode(true);
}

function show(region: Element, status: SyncStatus): void {
  const line = region.querySelector('[data-sync-line]');
  const action = region.querySelector('[data-sync-action]');
  if (line !== null) line.textContent = statusLine(status);
  const link = actionOf(region, status);
  action?.replaceChildren(...(link === null ? [] : [link]));
  region.removeAttribute('hidden');
}

export function wireSyncStatus(document: Document, deps: StatusDeps): void {
  let persisted = false;
  deps.listen((data) => {
    const message = messageSchema.safeParse(data);
    if (!message.success) return;
    for (const region of document.querySelectorAll('[data-sync-status]')) {
      show(region, message.data.status);
    }
    if (!persisted) deps.persist();
    persisted = true;
  });
  deps.online(() => deps.post({ type: 'sync' }));
  deps.every(SYNC_EVERY_MS, () => {
    if (deps.visible()) deps.post({ type: 'sync' });
  });
  deps.post({ type: 'status' });
}
