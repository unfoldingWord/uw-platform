import type { SyncReport } from '@uw/sync-client/engine';
import type { ReplicaMeta } from '@uw/sync-client/store';
import type { Frame } from '@uw/ui/components/shell.tsx';
import type { NavItem } from '@uw/ui/components/sidebar.tsx';
import { initialsOf } from '@uw/ui/components/person-chip.tsx';
import type { OfflineConfig } from '../offline-config.ts';
import { statusNow } from '../status-core.ts';
import { statusLine } from '../status-words.ts';
import type { ScreenContext } from './context.ts';
import { offlinePaths } from './paths.ts';

const items = [
  { label: 'Home', icon: 'house', href: offlinePaths.home },
  { label: 'Pages', icon: 'book-open', href: offlinePaths.wiki },
  { label: 'Tasks', icon: 'list-check', href: offlinePaths.tasks },
  { label: 'Collections', icon: 'table', href: offlinePaths.collections },
  { label: 'Reconnect Review', icon: 'user-check', href: offlinePaths.reconnect },
] as const;

const servedOffline: SyncReport = {
  outcome: 'offline',
  reason: null,
  rounds: 0,
  erased: false,
  sent: 0,
  held: 0,
  waiting: 0,
  syncedAt: null,
};

export async function statusRole(context: ScreenContext): Promise<string> {
  const status =
    context.status ??
    (await statusNow(context.store, { syncing: false, report: servedOffline }, context.now));
  return statusLine(status, context.clock);
}

function personOf(meta: ReplicaMeta, role: string): Frame['person'] {
  if (meta.person === null) return null;
  return {
    initials: initialsOf(meta.person.name),
    name: meta.person.name,
    email: '',
    role,
  };
}

export function offlineFrame(
  meta: ReplicaMeta,
  config: OfflineConfig,
  role: string,
  more: readonly NavItem[] = [],
): Frame {
  return {
    sections: [{ heading: 'On This Device', items: [...items, ...more] }],
    person: personOf(meta, role),
    logOut: { label: 'Log Out', href: '/cdn-cgi/access/logout' },
    waiting: 0,
    status: null,
    wordmarkPath: config.wordmarkPath,
  };
}
