import type { SyncStatus } from '@uw/sync-client/status';
import type { StatusAction, StatusView } from '@uw/offline-ui/status-words';

const RETRY_SECONDS = 30;

export type LiveFacts = {
  readonly status: SyncStatus;
  readonly unsent: number;
  readonly triedAt: number;
};

type Kind = SyncStatus['kind'];
type Say = (status: SyncStatus, facts: LiveFacts) => StatusView;

function view(
  kind: Exclude<StatusView['kind'], 'refused'>,
  at: number,
  count = 0,
  action: StatusAction = 'none',
): StatusView {
  return { kind, at, count, action };
}

const sending: Say = (_status, facts) => view('sending', facts.triedAt, facts.unsent);

function upToDate(status: SyncStatus, facts: LiveFacts): StatusView {
  const at = status.kind === 'up_to_date' ? Date.parse(status.at) : facts.triedAt;
  return facts.unsent > 0 ? view('waiting', at, facts.unsent) : view('up_to_date', at);
}

function refused(status: SyncStatus, facts: LiveFacts): StatusView {
  const reason = status.kind === 'refused' ? status.reason : 'not_wired';
  return { kind: 'refused', at: facts.triedAt, count: 0, action: 'none', reason };
}

const views: { readonly [K in Kind]: Say } = {
  up_to_date: upToDate,
  syncing: sending,
  check_owner: sending,
  erased: sending,
  not_synced: sending,
  offline: (_status, facts) => view('sync_failed', facts.triedAt, RETRY_SECONDS, 'try_now'),
  needs_you: (status, facts) =>
    view('conflicts', facts.triedAt, status.kind === 'needs_you' ? status.held : 0, 'review'),
  sign_in: (_status, facts) => view('sign_in', facts.triedAt, 0, 'sign_in'),
  erase_soon: (status, facts) =>
    view('erase_soon', facts.triedAt, status.kind === 'erase_soon' ? status.daysLeft : 0),
  revoked: (_status, facts) => view('revoked', facts.triedAt),
  update_needed: (_status, facts) => view('update_needed', facts.triedAt),
  refused,
};

export function liveView(facts: LiveFacts): StatusView {
  return views[facts.status.kind](facts.status, facts);
}
