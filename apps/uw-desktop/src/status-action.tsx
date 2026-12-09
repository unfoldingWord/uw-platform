import { jsx, type Child } from 'hono/jsx';
import type { SyncStatus } from '@uw/sync-client/status';
import { Button } from '@uw/ui/components/button.tsx';
import { HumanActionLink } from '@uw/ui/components/human-action.tsx';
import { RECONNECT_REVIEW_PATH } from '@uw/ui/components/sync-status.tsx';

type DesktopAction = 'sign_in' | 'sign_out' | 'sync';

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
  ['revoked', () => <ActionButton action="sign_out" label="Sign out and sign in again" />],
  ['check_owner', () => <ActionButton action="sync" label="Sync now" />],
  ['offline', () => <ActionButton action="sync" label="Sync now" />],
]);

function StatusAction(props: { readonly status: SyncStatus }) {
  return actions.get(props.status.kind)?.() ?? null;
}

export async function statusActionHtml(status: SyncStatus): Promise<string> {
  return jsx(StatusAction, { status }).toString();
}
