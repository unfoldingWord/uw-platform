import { jsx, type Child } from 'hono/jsx';
import type { SyncStatus } from '@uw/sync-client/status';
import { Button, ButtonLink } from '@uw/ui/components/button.tsx';
import { HumanActionLink } from '@uw/ui/components/human-action.tsx';
import { RECONNECT_REVIEW_PATH } from '@uw/ui/components/sync-status.tsx';
import { statusActionLabel } from '@uw/offline-ui/status-words';
import { SIGN_OUT_PATH } from './screens/paths.ts';

type DesktopAction = 'sign_in' | 'sync' | 'try_now' | 'go_live' | 'keep_editing' | 'discard_leave';

function ActionButton(props: { readonly action: DesktopAction; readonly label: string }) {
  return (
    <Button size="sm" attrs={{ 'data-desktop-action': props.action }}>
      {props.label}
    </Button>
  );
}

const actions: ReadonlyMap<SyncStatus['kind'], () => Child> = new Map([
  [
    'needs_you',
    () => (
      <HumanActionLink
        href={RECONNECT_REVIEW_PATH}
        label="Review them"
        name="Open the reconnect review"
        icon="user-check"
      />
    ),
  ],
  ['sign_in', () => <ActionButton action="sign_in" label="Sign in again" />],
  [
    'revoked',
    () => (
      <ButtonLink href={SIGN_OUT_PATH} size="sm">
        Sign out and sign in again
      </ButtonLink>
    ),
  ],
  ['check_owner', () => <ActionButton action="sync" label="Sync now" />],
  ['offline', () => <ActionButton action="try_now" label="Try now" />],
]);

function StatusAction(props: { readonly status: SyncStatus }) {
  return actions.get(props.status.kind)?.() ?? null;
}

export async function statusActionHtml(status: SyncStatus): Promise<string> {
  return jsx(StatusAction, { status }).toString();
}

export async function goLiveHtml(): Promise<string> {
  const label = statusActionLabel('go_live') ?? '';
  return jsx(ActionButton, { action: 'go_live', label }).toString();
}

export async function askBeforeLeavingHtml(discard: string): Promise<string> {
  const keep = await jsx(ActionButton, {
    action: 'keep_editing',
    label: 'Keep editing',
  }).toString();
  const go = await jsx(ActionButton, {
    action: 'discard_leave',
    label: discard,
  }).toString();
  return `${keep} ${go}`;
}
