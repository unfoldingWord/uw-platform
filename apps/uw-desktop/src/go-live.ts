import type { SurfaceBridge } from './bridge.ts';
import type { DirtyWatch } from './dirty.ts';
import type { Outcome } from './hold-request.ts';
import { settled, type Action } from './session.ts';
import { DESKTOP_ENDPOINT, desktopScreens } from './screens/paths.ts';

export type Asked = 'live' | 'back' | 'leave';

export type Leave = {
  asking: Asked | null;
  focus: 'ask' | 'field' | null;
  pending: (() => Promise<boolean>) | null;
};

export type GoLiveDeps = {
  readonly surface: SurfaceBridge;
  readonly document: Document;
  readonly here: () => URL;
  readonly dirty: DirtyWatch;
  readonly leave: Leave;
  readonly back: () => Promise<boolean>;
};

const NOT_OPENED = 'The live page could not be opened. Try again.';
const NOT_BACK = 'This screen could not go back. Use the menu to leave it.';
const failures: ReadonlyMap<Asked, string> = new Map([
  ['live', NOT_OPENED],
  ['back', NOT_BACK],
  ['leave', NOT_OPENED],
]);
const ASK_FIRST = '[data-sync-action] [data-desktop-action="keep_editing"]';

function livePath(url: URL): string {
  const copyOnly = desktopScreens.has(url.pathname) || url.pathname.startsWith('/offline/');
  return copyOnly ? '/' : `${url.pathname}${url.search}`;
}

export function stopAsking(leave: Leave): void {
  leave.asking = null;
  leave.pending = null;
}

export function askFirst(leave: Leave, asked: Asked, go: () => Promise<boolean>): void {
  leave.asking = asked;
  leave.pending = go;
  leave.focus = 'ask';
}

async function askOrGo(deps: GoLiveDeps, asked: Asked, go: () => Promise<boolean>) {
  if (deps.dirty.dirty()) {
    askFirst(deps.leave, asked, go);
    return { text: '' };
  }
  return { text: (await go()) ? '' : (failures.get(asked) ?? '') };
}

async function keepEditing(deps: GoLiveDeps): Promise<Outcome> {
  stopAsking(deps.leave);
  deps.leave.focus = 'field';
  return { text: '' };
}

async function discardAndLeave(deps: GoLiveDeps): Promise<Outcome> {
  const { asking, pending } = deps.leave;
  stopAsking(deps.leave);
  if (asking === null || pending === null) return { text: '' };
  if (!(await pending())) return { text: failures.get(asking) ?? '' };
  for (const form of deps.document.querySelectorAll('form')) form.reset();
  deps.dirty.check();
  return { text: '' };
}

export function goLiveActions(deps: GoLiveDeps): ReadonlyMap<string, Action> {
  const live = () => settled(deps.surface.showLive(livePath(deps.here())));
  return new Map<string, Action>([
    [`${DESKTOP_ENDPOINT}/go_live`, () => askOrGo(deps, 'live', live)],
    [`${DESKTOP_ENDPOINT}/back`, () => askOrGo(deps, 'back', deps.back)],
    [`${DESKTOP_ENDPOINT}/keep_editing`, () => keepEditing(deps)],
    [`${DESKTOP_ENDPOINT}/discard_leave`, () => discardAndLeave(deps)],
  ]);
}

function focusFirst(candidates: Iterable<Element>, document: Document): void {
  for (const candidate of candidates) {
    (candidate as HTMLElement).focus();
    if (document.activeElement === candidate) return;
  }
}

export function focusAfterPaint(document: Document, leave: Leave, dirty: DirtyWatch): void {
  const wanted = leave.focus;
  leave.focus = null;
  if (wanted === 'ask') focusFirst(document.querySelectorAll(ASK_FIRST), document);
  if (wanted === 'field') focusFirst(dirty.changed(), document);
}
