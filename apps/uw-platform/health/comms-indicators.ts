import type { HealthIndicator } from '@uw/contracts';
import { calendarConfigOf } from '../comms/calendar/config.ts';
import { calendarTotals, type CalendarTotals } from '../comms/lists/calendars.ts';
import {
  channelTotals,
  latestChannelCounts,
  type ChannelTotals,
} from '../comms/lists/channel-status.ts';
import type { DatabaseHandle } from '../database.ts';
import type { Bindings } from '../env.ts';
import { zulipConfigOf } from '../notify/zulip/config.ts';

type Within = <T>(work: Promise<T>) => Promise<T>;

export type CommsProbe = { readonly at: Date; readonly within: Within };

function plural(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}

function channelsIndicator(totals: ChannelTotals): HealthIndicator {
  const name = 'zulip_channels';
  if (totals.checked === 0) return { name, status: 'ok', detail: 'no channel checked yet' };
  const parts = [
    totals.areasWithDifferences === 0
      ? null
      : `${plural(totals.differences, 'difference', 'differences')} in ${plural(totals.areasWithDifferences, 'area', 'areas')}`,
    totals.unreadable === 0
      ? null
      : plural(totals.unreadable, 'channel unreadable', 'channels unreadable'),
  ].filter((part): part is string => part !== null);
  if (parts.length === 0) return { name, status: 'ok', detail: 'every checked channel is in step' };
  return { name, status: 'amber', detail: parts.join(' · ') };
}

function calendarIndicator(totals: CalendarTotals): HealthIndicator {
  const name = 'calendar_sync';
  if (totals.watched === 0) return { name, status: 'ok', detail: 'no calendar watched' };
  const parts = [
    totals.stale === 0
      ? null
      : `no sync in 24 h for ${plural(totals.stale, 'calendar', 'calendars')}`,
    totals.failing === 0
      ? null
      : `last sync failed for ${plural(totals.failing, 'calendar', 'calendars')}`,
    totals.paused === 0 ? null : plural(totals.paused, 'calendar paused', 'calendars paused'),
  ].filter((part): part is string => part !== null);
  if (parts.length === 0) {
    return {
      name,
      status: 'ok',
      detail: `${plural(totals.watched, 'calendar', 'calendars')} in sync`,
    };
  }
  return { name, status: 'amber', detail: parts.join(' · ') };
}

async function channels(handle: DatabaseHandle, probe: CommsProbe): Promise<HealthIndicator> {
  try {
    return channelsIndicator(channelTotals(await probe.within(latestChannelCounts(handle.db))));
  } catch {
    return { name: 'zulip_channels', status: 'red', detail: 'channel checks unreadable' };
  }
}

async function calendars(handle: DatabaseHandle, probe: CommsProbe): Promise<HealthIndicator> {
  try {
    return calendarIndicator(await probe.within(calendarTotals(handle.db, probe.at)));
  } catch {
    return { name: 'calendar_sync', status: 'red', detail: 'calendar sources unreadable' };
  }
}

export async function commsIndicators(
  env: Bindings,
  handle: DatabaseHandle | null,
  probe: CommsProbe,
): Promise<readonly HealthIndicator[]> {
  const zulip: HealthIndicator =
    zulipConfigOf(env) === null || handle === null
      ? { name: 'zulip_channels', status: 'not_configured', detail: 'Zulip is not set up' }
      : await channels(handle, probe);
  const calendar: HealthIndicator =
    calendarConfigOf(env) === null || handle === null
      ? { name: 'calendar_sync', status: 'not_configured', detail: 'Google Calendar is not set up' }
      : await calendars(handle, probe);
  return [zulip, calendar];
}
