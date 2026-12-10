import './jitless.ts';
import { reconnectingSocket, type LiveTimers } from '../live/session.ts';
import { wireAutosubmit, wireBoards } from './collection-board.ts';
import { wireCommandForms } from './command-form.ts';
import { wireDraftEditor } from './draft-editor.ts';
import { startLive } from './live.ts';
import { morphMain } from './morph.ts';
import { wireNavigating } from './navigating.ts';
import { wireJdNumbers } from './jd-numbers.ts';
import { wireNewWorkflow } from './new-workflow.ts';
import { wirePageUpload } from './page-upload.ts';
import { wireEditKey } from './edit-key.ts';
import { wireLeaveEdit } from './leave-edit.ts';
import { wireFavourite } from './favourite.ts';
import { wirePassageComment } from './passage.ts';
import { wirePickFilter } from './pick-filter.ts';
import { wirePrint } from './print.ts';
import { browserPush, wirePushControl } from './push-subscribe.ts';
import { wireQuickSwitcher } from './quick-switcher.ts';
import { createRefresher } from './refresh.ts';
import { wireReveal } from './reveal.ts';
import { wireTaskChecklist } from './task-checklist.ts';
import { wireTaskFiles } from './task-files.ts';
import { inApp, registerWorker } from './register.ts';
import { wireOfflineForms } from './offline-forms.ts';
import { wireDesktopGuard } from './desktop-guard.ts';
import { wireFreshOnRestore } from './restored-page.ts';
import { desktopStatus, desktopStatusDeps, wireSyncStatus } from './sync-status.ts';
import { openIdbStore } from '@uw/sync-client/idb-store';
import type { ReplicaStore } from '@uw/sync-client/store';

const timers: LiveTimers = {
  setInterval: (run, ms) => window.setInterval(run, ms),
  clearInterval: (handle) => window.clearInterval(Number(handle)),
};

const go = (href: string): void => window.location.assign(href);
const openTab = (href: string): void => void window.open(href, '_blank', 'noopener');

function wireKeys(page: Document): void {
  wireEditKey(page, go);
  wireLeaveEdit(page, { go, confirm: (question) => window.confirm(question) });
  wireNavigating(page);
}

function wireTasks(page: Document, deps: Parameters<typeof wireTaskChecklist>[1]): void {
  wireTaskChecklist(page, deps);
  wireTaskFiles(page, { ...deps, confirm: (question) => window.confirm(question) });
  wirePickFilter(page);
}

function toWorker(message: { readonly type: 'sync' | 'status' }): void {
  navigator.serviceWorker?.controller?.postMessage(message);
}

function wireDesktop(page: Document): void {
  void registerWorker(navigator, true);
  wireDesktopGuard(window);
  wireSyncStatus(page, desktopStatusDeps(window, go), desktopStatus);
}

function wireWorker(page: Document): void {
  wireFreshOnRestore(window, () => window.location.reload());
  if (inApp(globalThis)) return wireDesktop(page);
  void registerWorker(navigator, false);
  let opened: Promise<ReplicaStore> | null = null;
  wireOfflineForms(page, {
    store: () => (opened ??= openIdbStore(window.indexedDB)),
    uuid: () => crypto.randomUUID(),
    now: () => new Date(),
    post: toWorker,
    go,
  });
  wireSyncStatus(page, {
    post: toWorker,
    listen: (handle) =>
      navigator.serviceWorker?.addEventListener('message', (event) => handle(event.data)),
    online: (run) => window.addEventListener('online', run),
    every: (ms, run) => void window.setInterval(run, ms),
    visible: () => page.visibilityState === 'visible',
    persist: () => void navigator.storage?.persist?.().catch(() => false),
  });
}

document.addEventListener('DOMContentLoaded', () => {
  const send: typeof fetch = (input, init) => window.fetch(input, init);
  const refresher = createRefresher({ document, fetch: send, morph: morphMain });
  wireWorker(document);
  const commandDeps = {
    fetch: send,
    uuid: () => crypto.randomUUID(),
    afterAccepted: () => void refresher.refresh(),
  };
  wireCommandForms(document, commandDeps);
  wireBoards(document, commandDeps);
  wireTasks(document, commandDeps);
  wireAutosubmit(document);
  wireDraftEditor(document, {
    fetch: send,
    uuid: () => crypto.randomUUID(),
    timers: {
      setTimeout: (run, ms) => window.setTimeout(run, ms),
      clearTimeout: (handle) => window.clearTimeout(Number(handle)),
    },
  });
  wireNewWorkflow(document, {
    fetch: send,
    uuid: () => crypto.randomUUID(),
    go: (href) => window.location.assign(href),
  });
  wirePageUpload(document, { fetch: send, uuid: () => crypto.randomUUID() });
  wireJdNumbers(document, { fetch: send });
  wirePrint(document, () => window.print());
  wireFavourite(document, send);
  wireKeys(document);
  wirePassageComment(document, {
    selected: () => {
      const selection = window.getSelection();
      return { text: selection?.toString() ?? '', inside: selection?.anchorNode ?? null };
    },
    go: (href) => window.location.assign(href),
  });
  wireQuickSwitcher(document, { fetch: send, go, openTab });
  wireReveal(document, {
    fetch: send,
    uuid: () => crypto.randomUUID(),
    timers: {
      setTimeout: (run, ms) => window.setTimeout(run, ms),
      clearTimeout: (handle) => window.clearTimeout(Number(handle)),
    },
  });
  startLive(document, { fetch: send, connect: reconnectingSocket, timers, refresher });
  wirePushControl(document, { fetch: send, push: browserPush(navigator) });
});
