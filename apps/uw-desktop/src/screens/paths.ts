import type { NavItem } from '@uw/ui/components/sidebar.tsx';

export const SETTINGS_PATH = '/desktop/settings';
export const SIGN_OUT_PATH = '/desktop/sign-out';
export const SIGNING_IN_PATH = '/desktop/signing-in';
export const LIVE_SIGN_IN_PATH = '/?uw-sign-in=1';
export const DESKTOP_ENDPOINT = '/desktop';
export const HOLD_ENDPOINT = '/api/sync/commands';

export const desktopScreens: ReadonlySet<string> = new Set([
  SETTINGS_PATH,
  SIGN_OUT_PATH,
  SIGNING_IN_PATH,
]);

export const desktopNav: readonly NavItem[] = [
  { label: 'Settings', icon: 'laptop', href: SETTINGS_PATH },
];
