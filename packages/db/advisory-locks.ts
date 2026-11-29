import { sql, type SQL } from 'drizzle-orm';

export const advisoryLocks = {
  grantCommands: 'acl-grant-commands',
  pageReparenting: 'pages-reparenting',
  builtInCollections: 'collections-built-in',
  measureRunSlots: 'measure-run-slots',
} as const;

export const lockKeyPrefixes: readonly string[] = [
  'harness-stage-claims:',
  'harness-stages:',
  'harness_events:',
  'github-issue:',
  'github-repo:',
  'persona-activation:',
  'persona-identity:',
  'harness-breaker',
  'harness-run-persona:',
  'zulip-topics:',
  'assistant-request:',
  'assistant-harness:',
  'assistant-pool',
  'jd-allocation:',
  'comms-page-topics:',
  'comms-zoom-recording:',
];

export function githubRepoKey(repoId: number): string {
  return `github-repo:${repoId}`;
}

export function pageTopicsKey(channel: string): string {
  return `comms-page-topics:${channel.toLowerCase()}`;
}

export function zoomRecordingKey(zoomMeetingUuid: string): string {
  return `comms-zoom-recording:${zoomMeetingUuid}`;
}

export function advisoryLock(key: string): SQL {
  return sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

export function advisoryLockShared(key: string): SQL {
  return sql`SELECT pg_advisory_xact_lock_shared(hashtextextended(${key}, 0))`;
}
