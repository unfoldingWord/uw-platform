import { desc, sql } from 'drizzle-orm';
import { channelCheckOutcomeSchema, type ChannelCheckOutcome } from '@uw/contracts';
import type { Executor } from '@uw/db/client';
import { channelChecks } from '@uw/db/schema';

export type ChannelCount = {
  readonly jdArea: string;
  readonly channel: string | null;
  readonly outcome: ChannelCheckOutcome;
  readonly checkedAt: Date;
  readonly readersMissing: number;
  readonly membersWithoutRead: number;
};

export type ChannelTotals = {
  readonly checked: number;
  readonly areasWithDifferences: number;
  readonly differences: number;
  readonly unreadable: number;
};

export async function latestChannelCounts(db: Executor): Promise<ChannelCount[]> {
  const rows = await db
    .selectDistinctOn([channelChecks.jdArea], {
      jdArea: channelChecks.jdArea,
      channel: channelChecks.channel,
      outcome: channelChecks.outcome,
      checkedAt: channelChecks.checkedAt,
      readersMissing: sql<number>`cardinality(${channelChecks.readersMissing})`.mapWith(Number),
      membersWithoutRead: channelChecks.membersWithoutReadCount,
    })
    .from(channelChecks)
    .orderBy(channelChecks.jdArea, desc(channelChecks.checkedAt));
  return rows.map((row) => ({ ...row, outcome: channelCheckOutcomeSchema.parse(row.outcome) }));
}

export function differencesOf(count: ChannelCount): number {
  return count.readersMissing + count.membersWithoutRead;
}

export function channelTotals(counts: readonly ChannelCount[]): ChannelTotals {
  const differing = counts.filter((count) => differencesOf(count) > 0);
  return {
    checked: counts.length,
    areasWithDifferences: differing.length,
    differences: differing.reduce((sum, count) => sum + differencesOf(count), 0),
    unreadable: counts.filter((count) => count.outcome === 'channel_unreadable').length,
  };
}
