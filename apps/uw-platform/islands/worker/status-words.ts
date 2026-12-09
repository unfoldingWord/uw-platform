import type { SyncStatus } from '@uw/sync-client/status';
import { formatInstant } from '@uw/core/dates';

function changes(count: number): string {
  return count === 1 ? '1 change' : `${count} changes`;
}

function needYou(count: number): string {
  return count === 1 ? '1 change needs you' : `${count} changes need you`;
}

function days(count: number): string {
  return count === 1 ? '1 day' : `${count} days`;
}

function offline(waiting: number): string {
  return waiting === 0
    ? 'Offline. Nothing waits to be sent.'
    : `Offline with ${changes(waiting)} waiting`;
}

type Kind = SyncStatus['kind'];
type Words = { readonly [K in Kind]: (status: Extract<SyncStatus, { kind: K }>) => string };

const words: Words = {
  up_to_date: (status) => `Up to date as of ${formatInstant(new Date(status.at))}`,
  syncing: () => 'Syncing',
  offline: (status) => offline(status.waiting),
  needs_you: (status) => needYou(status.held),
  sign_in: () => 'Sign in again to sync this copy.',
  erase_soon: (status) => `This copy is erased in ${days(status.daysLeft)} unless you connect.`,
  revoked: () =>
    'This copy was removed from this device. Sign out and sign in again to start a new copy.',
  check_owner: () => 'Someone signed in again. This copy is hidden until it syncs.',
  erased: () => 'This copy was erased. Connect to start a new one.',
  not_synced: () => 'Not synced yet',
};

export function statusLine(status: SyncStatus): string {
  const say = words[status.kind] as (shown: SyncStatus) => string;
  return say(status);
}
