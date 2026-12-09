import type { ReplicaMeta } from '@uw/sync-client/store';
import type { Frame } from '@uw/ui/components/shell.tsx';
import type { NavItem } from '@uw/ui/components/sidebar.tsx';
import { initialsOf } from '@uw/ui/components/person-chip.tsx';
import type { OfflineConfig } from '../offline-config.ts';
import { offlinePaths } from './paths.ts';

const items = [
  { label: 'Home', icon: 'house', href: offlinePaths.home },
  { label: 'Pages', icon: 'book-open', href: offlinePaths.wiki },
  { label: 'Tasks', icon: 'list-check', href: offlinePaths.tasks },
  { label: 'Collections', icon: 'table', href: offlinePaths.collections },
  { label: 'Reconnect Review', icon: 'user-check', href: offlinePaths.reconnect },
] as const;

function personOf(meta: ReplicaMeta): Frame['person'] {
  if (meta.person === null) return null;
  return {
    initials: initialsOf(meta.person.name),
    name: meta.person.name,
    email: '',
    role: 'Working offline',
  };
}

export function offlineFrame(
  meta: ReplicaMeta,
  config: OfflineConfig,
  more: readonly NavItem[] = [],
): Frame {
  return {
    sections: [{ heading: 'On This Device', items: [...items, ...more] }],
    person: personOf(meta),
    logOut: { label: 'Log Out', href: '/cdn-cgi/access/logout' },
    waiting: 0,
    status: null,
    wordmarkPath: config.wordmarkPath,
  };
}
