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

export function statusLine(status: SyncStatus): string {
  switch (status.kind) {
    case 'up_to_date':
      return `Up to date as of ${formatInstant(new Date(status.at))}`;
    case 'syncing':
      return 'Syncing';
    case 'offline':
      return status.waiting === 0
        ? 'Offline. Nothing waits to be sent.'
        : `Offline with ${changes(status.waiting)} waiting`;
    case 'needs_you':
      return needYou(status.held);
    case 'sign_in':
      return 'Sign in again to sync this copy.';
    case 'erase_soon':
      return `This copy is erased in ${days(status.daysLeft)} unless you connect.`;
    case 'erased':
      return 'This copy was erased. Connect to start a new one.';
    case 'not_synced':
      return 'Not synced yet';
  }
}
