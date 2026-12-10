import { refusedReasons, type SyncStatus } from '@uw/sync-client/status';
import { formatLocalInstant, type LocalClock } from '@uw/core/dates';
import { z } from 'zod';

function changes(count: number): string {
  return count === 1 ? '1 change' : `${count} changes`;
}

function needYou(count: number): string {
  return count === 1 ? '1 change needs you' : `${count} changes need you`;
}

function needReview(count: number): string {
  return count === 1 ? '1 change needs review' : `${count} changes need review`;
}

function days(count: number): string {
  return count === 1 ? '1 day' : `${count} days`;
}

function seconds(count: number): string {
  return count === 1 ? '1 second' : `${count} seconds`;
}

function offline(waiting: number): string {
  return waiting === 0
    ? 'Offline. Nothing waits to be sent.'
    : `Offline with ${changes(waiting)} waiting`;
}

function systemClock(): LocalClock {
  return { now: new Date() };
}

type Kind = SyncStatus['kind'];
type Refused = Extract<SyncStatus, { kind: 'refused' }>['reason'];

const refusals: { readonly [R in Refused]: string } = {
  not_wired: 'offline copies are not turned on for this platform.',
  pending_approval: 'your access is waiting for approval.',
  not_permitted: 'you may not keep an offline copy.',
};

const stoppedWords = {
  updateNeeded: 'This app needs an update to keep syncing.',
  revoked:
    'This copy was removed from this device. Sign out and sign in again to start a new copy.',
  eraseSoon: (daysLeft: number) => `This copy is erased in ${days(daysLeft)} unless you connect.`,
  refused: (status: { readonly reason: Refused }) =>
    `Sync is not available: ${refusals[status.reason]}`,
};

type Words = {
  readonly [K in Kind]: (status: Extract<SyncStatus, { kind: K }>, clock: LocalClock) => string;
};

const words: Words = {
  up_to_date: (status, clock) =>
    `Up to date as of ${formatLocalInstant(new Date(status.at), clock)}`,
  syncing: () => 'Syncing',
  offline: (status) => offline(status.waiting),
  needs_you: (status) => needYou(status.held),
  sign_in: () => 'Sign in again to sync this copy.',
  erase_soon: (status) => stoppedWords.eraseSoon(status.daysLeft),
  revoked: () => stoppedWords.revoked,
  check_owner: () => 'Someone signed in again. This copy is hidden until it syncs.',
  erased: () => 'This copy was erased. Connect to start a new one.',
  not_synced: () => 'Not synced yet',
  refused: (status) => stoppedWords.refused(status),
  update_needed: () => stoppedWords.updateNeeded,
};

export function statusLine(status: SyncStatus, clock: LocalClock = systemClock()): string {
  const say = words[status.kind] as (shown: SyncStatus, clock: LocalClock) => string;
  return say(status, clock);
}

export const statusViewKinds = [
  'up_to_date',
  'sending',
  'waiting',
  'offline_live',
  'sign_in',
  'sync_failed',
  'conflicts',
  'reachable_dirty',
  'refused',
  'update_needed',
  'erase_soon',
  'revoked',
] as const;

export const statusActions = ['none', 'try_now', 'sign_in', 'review', 'go_live'] as const;

export type StatusAction = (typeof statusActions)[number];

export type StatusSurface = 'live' | 'copy';

const latestInstant = 8.64e15;

export const statusViewSchema = z
  .strictObject({
    kind: z.enum(statusViewKinds),
    at: z.number().int().min(0).max(latestInstant),
    count: z.number().int().min(0),
    action: z.enum(statusActions),
    reason: z.enum(refusedReasons).optional(),
  })
  .refine((view) => (view.kind === 'refused') === (view.reason !== undefined), {
    message: 'a refused status names its reason, and no other status has one',
    path: ['reason'],
  });

export type StatusView = z.infer<typeof statusViewSchema>;

type ViewKind = StatusView['kind'];
type Say = (view: StatusView, clock: LocalClock) => string | null;
type ViewWords = { readonly live: Say; readonly copy: Say };

function copyFrom(view: StatusView, clock: LocalClock): string {
  return `Offline · this computer's copy from ${formatLocalInstant(new Date(view.at), clock)}`;
}

function failed(view: StatusView, clock: LocalClock): string {
  const at = formatLocalInstant(new Date(view.at), clock);
  return `Could not reach the platform at ${at}. Trying again in ${seconds(view.count)}.`;
}

function same(say: Say): ViewWords {
  return { live: say, copy: say };
}

function refusedView(view: StatusView): string {
  return stoppedWords.refused({ reason: view.reason ?? 'not_wired' });
}

const hidden: Say = () => null;
const waitingCopy: Say = (view, clock) =>
  `${copyFrom(view, clock)} · ${changes(view.count)} waiting`;

const viewWords: { readonly [K in ViewKind]: ViewWords } = {
  up_to_date: { live: hidden, copy: copyFrom },
  sending: { live: hidden, copy: waitingCopy },
  waiting: { live: (view) => `${changes(view.count)} waiting to send`, copy: waitingCopy },
  offline_live: {
    live: () => 'Offline. This page will not save until you are back online',
    copy: hidden,
  },
  sign_in: same(() => "Sign in again to keep this computer's copy current"),
  sync_failed: same(failed),
  conflicts: same((view) => needReview(view.count)),
  reachable_dirty: { live: hidden, copy: () => 'Back online' },
  refused: same(refusedView),
  update_needed: same(() => stoppedWords.updateNeeded),
  erase_soon: same((view) => stoppedWords.eraseSoon(view.count)),
  revoked: same(() => stoppedWords.revoked),
};

export function statusViewLine(
  view: StatusView,
  surface: StatusSurface,
  clock: LocalClock = systemClock(),
): string | null {
  const say = viewWords[view.kind];
  return surface === 'live' ? say.live(view, clock) : say.copy(view, clock);
}

const actionLabels: { readonly [A in StatusAction]: string | null } = {
  none: null,
  try_now: 'Try now',
  sign_in: 'Sign in',
  review: 'Review them',
  go_live: 'Go to the live page',
};

const labelOf = new Map(Object.entries(actionLabels));

export function statusActionLabel(action: StatusAction): string | null {
  return labelOf.get(action) ?? null;
}
