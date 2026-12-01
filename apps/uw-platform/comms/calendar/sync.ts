import type { CalendarSyncOutcome, GoogleCalendarEvent } from '@uw/contracts';
import type { Principal } from '@uw/core/principal';
import type { Database } from '@uw/db/client';
import { watcherActing } from '../meetings/authority.ts';
import { meetingForEvent, type JoinDeps } from '../meetings/event-meetings.ts';
import { mirroredEventOf, unmirroredReason } from '../meetings/joins.ts';
import type { CalendarApi } from './client.ts';
import {
  activeSources,
  dirtySources,
  pauseSource,
  recordUnwired,
  upsertEvent,
  type CalendarSource,
} from './events.ts';
import {
  advanceCursor,
  beginFullScan,
  claimWalk,
  finishWalk,
  releaseWalk,
  restartFullScan,
  type WalkClaim,
} from './walks.ts';
import { withdrawEvent } from './withdraw.ts';

export type CalendarSyncDeps = JoinDeps & {
  readonly calendar: CalendarApi | null;
  readonly appOrigin: string | null;
};

export type SourceSync = CalendarSyncOutcome | 'watch_paused' | 'incomplete' | 'busy';
export type SyncMode = 'incremental' | 'full';

const MINUTE_SOURCES = 5;
export const MINUTE_PAGES = 5;
const NIGHTLY_PAGES = 40;

type Pass = {
  readonly source: CalendarSource;
  readonly watcher: Principal;
  readonly calendar: CalendarApi;
  readonly pages: number;
  readonly claim: WalkClaim;
};

async function withdrawn(deps: CalendarSyncDeps, pass: Pass, event: GoogleCalendarEvent) {
  const withdrawal = { sourceId: pass.source.id, entityPageId: pass.source.entityPageId };
  const reason = unmirroredReason(event) ?? 'unspannable';
  const cancelled = event.status === 'cancelled';
  await deps.db.transaction((tx) =>
    withdrawEvent(tx, { ...withdrawal, at: deps.now() }, { eventId: event.id, reason, cancelled }),
  );
}

async function mirror(deps: CalendarSyncDeps, pass: Pass, event: GoogleCalendarEvent) {
  const mirrored = mirroredEventOf(event, deps.appOrigin);
  if (mirrored === null) return withdrawn(deps, pass, event);
  const row = await deps.db.transaction((tx) =>
    upsertEvent(tx, { id: deps.newId(), sourceId: pass.source.id, at: deps.now() }, mirrored),
  );
  await meetingForEvent(deps, {
    source: pass.source,
    watcher: pass.watcher,
    event: row,
    platformMeetingPageId: mirrored.platformMeetingPageId,
    create: 'in_window',
  });
}

type Walk = {
  readonly outcome: CalendarSyncOutcome | 'incomplete' | 'busy';
  readonly syncToken?: string | undefined;
};

async function walk(deps: CalendarSyncDeps, pass: Pass): Promise<Walk> {
  const { source } = pass;
  const base = source.fullScanStartedAt === null ? source.syncToken : null;
  let pageToken = source.pageToken;
  for (let page = 0; page < pass.pages; page += 1) {
    const answer = await pass.calendar.changes(source.googleCalendarId, base, pageToken);
    if (!answer.ok) return { outcome: answer.reason };
    for (const event of answer.value.items) await mirror(deps, pass, event);
    const next = answer.value.nextPageToken;
    if (answer.value.nextSyncToken !== undefined || next === undefined) {
      return { outcome: 'ok', syncToken: answer.value.nextSyncToken };
    }
    if (!(await advanceCursor(deps.db, pass.claim, next, deps.now()))) return { outcome: 'busy' };
    pageToken = next;
  }
  return { outcome: 'incomplete' };
}

async function walked(deps: CalendarSyncDeps, pass: Pass): Promise<Walk> {
  const first = await walk(deps, pass);
  if (first.outcome !== 'token_expired') return first;
  const restarted = await restartFullScan(deps.db, pass.claim, deps.now());
  if (restarted === null) return { outcome: 'busy' };
  return walk(deps, { ...pass, source: restarted });
}

async function claimed(db: Database, claim: WalkClaim, at: Date, mode: SyncMode) {
  const row = await claimWalk(db, claim, at);
  if (row === null || mode === 'incremental' || row.fullScanStartedAt !== null) return row;
  return beginFullScan(db, claim, at);
}

async function settled(deps: CalendarSyncDeps, pass: Pass, result: Walk): Promise<SourceSync> {
  const at = deps.now();
  if (result.outcome === 'ok') {
    const end = { syncToken: result.syncToken, entityPageId: pass.source.entityPageId, at };
    return (await finishWalk(deps.db, pass.claim, end)) ? 'ok' : 'busy';
  }
  const quiet = result.outcome === 'incomplete' || result.outcome === 'busy';
  await releaseWalk(deps.db, pass.claim, quiet ? null : result.outcome, at);
  return result.outcome;
}

export async function syncSource(
  deps: CalendarSyncDeps,
  source: CalendarSource,
  pages: number,
  mode: SyncMode = 'incremental',
): Promise<SourceSync> {
  const at = deps.now();
  const watcher = await watcherActing(deps.db, source, at);
  if (watcher === null) {
    await pauseSource(deps.db, source.id);
    return 'watch_paused';
  }
  if (deps.calendar === null) {
    await recordUnwired(deps.db, source, at);
    return 'not_wired';
  }
  const claim = { sourceId: source.id, claim: deps.newId() };
  const row = await claimed(deps.db, claim, at, mode);
  if (row === null) return 'busy';
  const pass = { source: row, watcher, calendar: deps.calendar, pages, claim };
  return settled(deps, pass, await walked(deps, pass));
}

export type SyncTally = Readonly<Partial<Record<SourceSync, number>>>;

function tallied(outcomes: readonly SourceSync[]): SyncTally {
  const counts = new Map<SourceSync, number>();
  for (const outcome of outcomes) counts.set(outcome, (counts.get(outcome) ?? 0) + 1);
  return Object.fromEntries(counts);
}

export async function syncDirtyCalendars(deps: CalendarSyncDeps): Promise<SyncTally> {
  const outcomes: SourceSync[] = [];
  for (const source of await dirtySources(deps.db, MINUTE_SOURCES)) {
    outcomes.push(await syncSource(deps, source, MINUTE_PAGES));
  }
  return tallied(outcomes);
}

export async function fullCalendarResync(deps: CalendarSyncDeps): Promise<SyncTally> {
  const outcomes: SourceSync[] = [];
  for (const source of await activeSources(deps.db)) {
    outcomes.push(await syncSource(deps, source, NIGHTLY_PAGES, 'full'));
  }
  return tallied(outcomes);
}
