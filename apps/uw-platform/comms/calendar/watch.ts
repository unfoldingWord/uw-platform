import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { CommsCommandOf, ErrorReason } from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Database, Executor } from '@uw/db/client';
import {
  calendarEvents,
  calendarSources,
  meetingCreates,
  meetings,
  meetingSeries,
} from '@uw/db/schema';
import { readPage } from '../../pages/store.ts';
import { watcherActing } from '../meetings/authority.ts';
import type { CalendarApi, CalendarChannel } from './client.ts';
import {
  markDirty,
  pauseSource,
  sourceById,
  watchesExpiringBy,
  type CalendarSource,
} from './events.ts';

export type WatchDeps = {
  readonly db: Database;
  readonly calendar: CalendarApi | null;
  readonly watchToken: string | null;
  readonly pushAddress: string | null;
  readonly now: () => Date;
  readonly newId: () => string;
};

export type WatchResult =
  | {
      readonly ok: true;
      readonly sourceId: string;
      readonly push: 'watching' | 'not_wired' | 'refused';
    }
  | { readonly ok: false; readonly reason: ErrorReason };

const WATCH_DAYS = 7;
const RENEW_WITHIN_MS = 48 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;

function administers(actor: Principal, area: string, at: Date): boolean {
  return actor.kind === 'person' && can(actor, 'admin', { kind: 'area', area }, at);
}

type Channel = { readonly channelId: string; readonly resourceId: string };

function channelOf(channelId: string | null, resourceId: string | null): Channel | null {
  return channelId === null || resourceId === null ? null : { channelId, resourceId };
}

async function stopChannel(deps: WatchDeps, channel: Channel | null): Promise<boolean> {
  if (deps.calendar === null || channel === null) return false;
  return (await deps.calendar.stop(channel)).ok;
}

async function swapChannel(deps: WatchDeps, source: CalendarSource, opened: CalendarChannel) {
  const old = channelOf(source.watchChannelId, source.watchResourceId);
  const current = source.watchChannelId;
  const [row] = await deps.db
    .update(calendarSources)
    .set({
      watchChannelId: opened.channelId,
      watchResourceId: opened.resourceId,
      watchExpiresAt: opened.expiresAt,
      previousWatchChannelId: old?.channelId ?? null,
      previousWatchResourceId: old?.resourceId ?? null,
    })
    .where(
      and(
        eq(calendarSources.id, source.id),
        current === null
          ? isNull(calendarSources.watchChannelId)
          : eq(calendarSources.watchChannelId, current),
      ),
    )
    .returning({ id: calendarSources.id });
  return row !== undefined;
}

async function retireChannel(deps: WatchDeps, source: CalendarSource): Promise<void> {
  await stopChannel(deps, channelOf(source.previousWatchChannelId, source.previousWatchResourceId));
  const old = channelOf(source.watchChannelId, source.watchResourceId);
  if (old === null || !(await stopChannel(deps, old))) return;
  await deps.db
    .update(calendarSources)
    .set({ previousWatchChannelId: null, previousWatchResourceId: null })
    .where(
      and(
        eq(calendarSources.id, source.id),
        eq(calendarSources.previousWatchChannelId, old.channelId),
      ),
    );
}

async function rotateChannel(deps: WatchDeps, source: CalendarSource) {
  const { calendar, watchToken, pushAddress } = deps;
  if (calendar === null || watchToken === null || pushAddress === null) return 'not_wired' as const;
  const expiresAt = new Date(deps.now().getTime() + WATCH_DAYS * DAY_MS);
  const opened = await calendar.watch(source.googleCalendarId, {
    channelId: deps.newId(),
    address: pushAddress,
    token: watchToken,
    expiresAt,
  });
  if (!opened.ok) return 'refused' as const;
  const channel = { ...opened.value, expiresAt: opened.value.expiresAt ?? expiresAt };
  if (!(await swapChannel(deps, source, channel))) {
    await stopChannel(deps, channel);
    return 'watching' as const;
  }
  await retireChannel(deps, source);
  return 'watching' as const;
}

async function claimed(
  deps: WatchDeps,
  actor: Principal,
  command: CommsCommandOf<'watch_calendar'>,
) {
  const values = {
    jdArea: command.jdArea,
    entityPageId: command.entityPageId,
    label: command.label,
    watchedBy: actor.identity,
    pausedReason: null,
  };
  await deps.db
    .insert(calendarSources)
    .values({ id: deps.newId(), googleCalendarId: command.googleCalendarId, ...values })
    .onConflictDoNothing();
  const [row] = await deps.db
    .select()
    .from(calendarSources)
    .where(eq(calendarSources.googleCalendarId, command.googleCalendarId));
  if (row === undefined || row.jdArea !== command.jdArea) return null;
  await deps.db.update(calendarSources).set(values).where(eq(calendarSources.id, row.id));
  return { ...row, ...values };
}

export async function watchCalendar(
  deps: WatchDeps,
  actor: Principal,
  command: CommsCommandOf<'watch_calendar'>,
): Promise<WatchResult> {
  const at = deps.now();
  if (!administers(actor, command.jdArea, at)) return { ok: false, reason: 'not_permitted' };
  if (command.entityPageId !== null) {
    const entity = await readPage(deps.db, actor, command.entityPageId, at);
    if (entity === null) return { ok: false, reason: 'page_not_found' };
  }
  const source = await claimed(deps, actor, command);
  if (source === null) return { ok: false, reason: 'not_permitted' };
  const push = await rotateChannel(deps, source);
  await markDirty(deps.db, source.id, at);
  return { ok: true, sourceId: source.id, push };
}

async function forget(tx: Executor, sourceId: string): Promise<void> {
  const events = tx
    .select({ id: calendarEvents.id })
    .from(calendarEvents)
    .where(eq(calendarEvents.sourceId, sourceId));
  await tx
    .update(meetings)
    .set({ calendarEventRowId: null })
    .where(inArray(meetings.calendarEventRowId, events));
  await tx
    .update(meetingSeries)
    .set({ sourceId: null })
    .where(eq(meetingSeries.sourceId, sourceId));
  await tx
    .update(meetingCreates)
    .set({ calendarSourceId: null })
    .where(eq(meetingCreates.calendarSourceId, sourceId));
  await tx.delete(calendarEvents).where(eq(calendarEvents.sourceId, sourceId));
  await tx.delete(calendarSources).where(eq(calendarSources.id, sourceId));
}

export async function unwatchCalendar(
  deps: WatchDeps,
  actor: Principal,
  command: CommsCommandOf<'unwatch_calendar'>,
): Promise<WatchResult> {
  const source = await sourceById(deps.db, command.sourceId);
  if (source === null) return { ok: false, reason: 'calendar_source_not_found' };
  if (!administers(actor, source.jdArea, deps.now())) return { ok: false, reason: 'not_permitted' };
  await stopChannel(deps, channelOf(source.watchChannelId, source.watchResourceId));
  await stopChannel(deps, channelOf(source.previousWatchChannelId, source.previousWatchResourceId));
  await deps.db.transaction((tx) => forget(tx, source.id));
  return { ok: true, sourceId: source.id, push: 'not_wired' };
}

export type RenewTally = {
  readonly renewed: number;
  readonly paused: number;
  readonly failed: number;
};

export async function renewCalendarWatches(deps: WatchDeps): Promise<RenewTally | 'not_wired'> {
  if (deps.calendar === null || deps.watchToken === null || deps.pushAddress === null) {
    return 'not_wired';
  }
  const tally = { renewed: 0, paused: 0, failed: 0 };
  const by = new Date(deps.now().getTime() + RENEW_WITHIN_MS);
  for (const source of await watchesExpiringBy(deps.db, by)) {
    if ((await watcherActing(deps.db, source, deps.now())) === null) {
      await pauseSource(deps.db, source.id);
      tally.paused += 1;
      continue;
    }
    const opened = await rotateChannel(deps, source);
    if (opened === 'watching') tally.renewed += 1;
    else tally.failed += 1;
  }
  return tally;
}
