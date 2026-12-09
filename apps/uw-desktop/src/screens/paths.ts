import type { NavItem } from '@uw/ui/components/sidebar.tsx';

export const SETTINGS_PATH = '/desktop/settings';
export const DESKTOP_ENDPOINT = '/desktop';
export const HOLD_ENDPOINT = '/api/sync/commands';

export const desktopNav: readonly NavItem[] = [
  { label: 'Settings', icon: 'laptop', href: SETTINGS_PATH },
];
