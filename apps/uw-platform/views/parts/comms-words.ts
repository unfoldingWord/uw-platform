import type {
  CalendarSyncOutcome,
  ChannelCheckOutcome,
  IntakeFrontmatter,
  RecordingState,
  TaskOrigin,
} from '@uw/contracts';

export const recordingWords: Readonly<Record<RecordingState, string>> = {
  pending: 'Recording waiting',
  copying: 'Recording copying',
  stored: 'Recording',
  too_large: 'Recording kept in Zoom',
  failed: 'Recording failed',
  not_wired: 'Recording not set up',
};

export const syncWords: Readonly<Record<CalendarSyncOutcome, string>> = {
  ok: 'Synced',
  refused: 'Google refused the last sync',
  unreachable: 'Google was unreachable',
  token_expired: 'Resyncing in full',
  not_wired: 'Not set up',
};

export const channelWords: Readonly<Record<ChannelCheckOutcome, string>> = {
  in_step: 'In step',
  drift: 'Differences',
  not_mapped: 'Not mapped',
  channel_unreadable: 'Channel unreadable',
  zulip_unreachable: 'Zulip unreachable',
  not_wired: 'Not set up',
};

export const originWords: Readonly<Record<TaskOrigin, string>> = {
  chat: 'from chat',
  meeting: 'from a meeting',
  agent: 'suggested by an agent',
};

export const filedViaWords: Readonly<Record<IntakeFrontmatter['filedVia'], string>> = {
  chat: 'Filed in chat',
  web: 'Filed on the web',
  mcp: 'Filed through an agent',
};

export const kindWords: Readonly<Record<IntakeFrontmatter['kind'], string>> = {
  request: 'Request',
  idea: 'Idea',
};

const SURE_BP = 8500;
const LIKELY_BP = 6500;
const BP_PER_PERCENT = 100;

export function likelihoodWords(confidenceBp: number): string {
  if (confidenceBp >= SURE_BP) return 'Sure';
  if (confidenceBp >= LIKELY_BP) return 'Likely';
  return 'Possible';
}

export function percentOf(confidenceBp: number): string {
  return `${String(Math.round(confidenceBp / BP_PER_PERCENT))}%`;
}

export function counted(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}
