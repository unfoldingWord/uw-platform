import type { CalendarSyncOutcome, GoogleCalendarEvent } from '@uw/contracts';
import type { Principal } from '@uw/core/principal';
import { watcherActing } from '../meetings/authority.ts';
import { meetingForEvent, type JoinDeps } from '../meetings/event-meetings.ts';
import { mirroredEventOf } from '../meetings/joins.ts';
import type { CalendarApi } from './client.ts';
import {
  activeSources,
  dirtySources,
  pauseSource,
  recordSync,
  settleUnmirrored,
  upsertEvent,
  type CalendarSource,
} from './events.ts';

export type CalendarSyncDeps = JoinDeps & {
  readonly calendar: CalendarApi | null;
  readonly appOrigin: string | null;
};

export type SourceSync = CalendarSyncOutcome | 'watch_paused' | 'incomplete';

const MINUTE_SOURCES = 5;
export const MINUTE_PAGES = 5;
const NIGHTLY_PAGES = 40;

type Pass = {
  readonly source: CalendarSource;
  readonly watcher: Principal;
  readonly calendar: CalendarApi;
  readonly pages: number;
};

async function mirror(deps: CalendarSyncDeps, pass: Pass, event: GoogleCalendarEvent) {
  const mirrored = mirroredEventOf(event, deps.appOrigin);
  if (mirrored === null) {
    await settleUnmirrored(deps.db, pass.source.id, event);
    return;
  }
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

type Walk = { readonly outcome: SourceSync; readonly syncToken?: string | null };

async function walk(deps: CalendarSyncDeps, pass: Pass, syncToken: string | null): Promise<Walk> {
  let pageToken: string | null = null;
  for (let page = 0; page < pass.pages; page += 1) {
    const answer = await pass.calendar.changes(pass.source.googleCalendarId, syncToken, pageToken);
    if (!answer.ok) return { outcome: answer.reason };
    for (const event of answer.value.items) await mirror(deps, pass, event);
    if (answer.value.nextSyncToken !== undefined) {
      return { outcome: 'ok', syncToken: answer.value.nextSyncToken };
    }
    pageToken = answer.value.nextPageToken ?? null;
    if (pageToken === null) return { outcome: 'ok' };
  }
  return { outcome: 'incomplete' };
}

async function walked(deps: CalendarSyncDeps, pass: Pass): Promise<Walk> {
  const first = await walk(deps, pass, pass.source.syncToken);
  if (first.outcome !== 'token_expired' || pass.source.syncToken === null) return first;
  await recordSync(deps.db, pass.source.id, {
    outcome: 'token_expired',
    syncToken: null,
    clean: false,
    at: deps.now(),
  });
  return walk(deps, pass, null);
}

export async function syncSource(
  deps: CalendarSyncDeps,
  source: CalendarSource,
  pages: number,
): Promise<SourceSync> {
  const at = deps.now();
  const watcher = await watcherActing(deps.db, source, at);
  if (watcher === null) {
    await pauseSource(deps.db, source.id);
    return 'watch_paused';
  }
  if (deps.calendar === null) {
    await recordSync(deps.db, source.id, {
      outcome: 'not_wired',
      syncToken: undefined,
      clean: true,
      at,
    });
    return 'not_wired';
  }
  const result = await walked(deps, { source, watcher, calendar: deps.calendar, pages });
  if (result.outcome === 'incomplete' || result.outcome === 'watch_paused') return result.outcome;
  await recordSync(deps.db, source.id, {
    outcome: result.outcome,
    syncToken: result.syncToken,
    clean: result.outcome === 'ok',
    at: deps.now(),
  });
  return result.outcome;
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
    outcomes.push(await syncSource(deps, { ...source, syncToken: null }, NIGHTLY_PAGES));
  }
  return tallied(outcomes);
}
