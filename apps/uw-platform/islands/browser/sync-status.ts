import { refusedReasons, type SyncStatus } from '@uw/sync-client/status';
import { z } from 'zod';
import {
  statusLine,
  statusViewLine,
  statusViewSchema,
  type StatusView,
} from '@uw/offline-ui/status-words';

export const SYNC_EVERY_MS = 300_000;
export const DESKTOP_STATUS_EVENT = 'uw-desktop-status';
export const DESKTOP_SYNC_PATH = '/desktop/sync';

type Shown = { readonly line: string | null; readonly action: string | null };
type StatusReader = (data: unknown) => Shown | null;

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

const needsTemplate = '[data-sync-needs]';
const signInTemplate = '[data-sync-sign-in]';
const signOutTemplate = '[data-sync-sign-out]';

const actions: ReadonlyMap<SyncStatus['kind'], string> = new Map([
  ['needs_you', needsTemplate],
  ['sign_in', signInTemplate],
  ['revoked', signOutTemplate],
]);

const viewActions: ReadonlyMap<StatusView['action'], string> = new Map([
  ['review', needsTemplate],
  ['sign_in', signInTemplate],
]);

const workerStatus: StatusReader = (data) => {
  const message = messageSchema.safeParse(data);
  if (!message.success) return null;
  const { status } = message.data;
  return { line: statusLine(status), action: actions.get(status.kind) ?? null };
};

function viewAction(view: StatusView): string | null {
  return view.kind === 'revoked' ? signOutTemplate : (viewActions.get(view.action) ?? null);
}

export const desktopStatus: StatusReader = (data) => {
  const view = statusViewSchema.safeParse(data);
  if (!view.success) return null;
  return { line: statusViewLine(view.data, 'live'), action: viewAction(view.data) };
};

function actionOf(region: Element, selector: string | null): Node | null {
  const template = selector === null ? null : region.querySelector(selector);
  if (template === null || !('content' in template)) return null;
  return (template.content as DocumentFragment).cloneNode(true);
}

function show(region: Element, shown: Shown): void {
  if (shown.line === null) {
    region.setAttribute('hidden', '');
    return;
  }
  const line = region.querySelector('[data-sync-line]');
  const action = region.querySelector('[data-sync-action]');
  if (line !== null) line.textContent = shown.line;
  const link = actionOf(region, shown.action);
  action?.replaceChildren(...(link === null ? [] : [link]));
  region.removeAttribute('hidden');
}

export function desktopStatusDeps(view: Window, go: (href: string) => void): StatusDeps {
  const nothing = (): void => undefined;
  return {
    post: (message) => {
      if (message.type === 'sync') go(DESKTOP_SYNC_PATH);
    },
    listen: (handle) =>
      view.addEventListener(DESKTOP_STATUS_EVENT, (event) =>
        handle((event as CustomEvent<unknown>).detail),
      ),
    online: nothing,
    every: nothing,
    visible: () => view.document.visibilityState === 'visible',
    persist: nothing,
  };
}

export function wireSyncStatus(
  document: Document,
  deps: StatusDeps,
  read: StatusReader = workerStatus,
): void {
  let persisted = false;
  deps.listen((data) => {
    const shown = read(data);
    if (shown === null) return;
    for (const region of document.querySelectorAll('[data-sync-status]')) show(region, shown);
    if (!persisted) deps.persist();
    persisted = true;
  });
  deps.online(() => deps.post({ type: 'sync' }));
  deps.every(SYNC_EVERY_MS, () => {
    if (deps.visible()) deps.post({ type: 'sync' });
  });
  deps.post({ type: 'status' });
}
