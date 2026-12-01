import { and, eq, inArray, sql } from 'drizzle-orm';
import type { MeetingSummary } from '@uw/contracts';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { meetings, taskOrigins, tasks } from '@uw/db/schema';
import { listMeetings } from '../meetings/reads.ts';
import { titlesOf } from './entities.ts';

const LIMIT = 100;

export type MeetingFilter = {
  readonly jdArea: string | null;
  readonly entityPageId: string | null;
  readonly mine: boolean;
  readonly from: Date;
  readonly to: Date;
};

export type MeetingLine = MeetingSummary & {
  readonly entityTitle: string | null;
  readonly organizerPersonId: string | null;
  readonly suggested: number;
};

async function organizersOf(db: Executor, pageIds: readonly string[]) {
  if (pageIds.length === 0) return new Map<string, string | null>();
  const rows = await db
    .select({ pageId: meetings.pageId, organizer: meetings.organizerPersonId })
    .from(meetings)
    .where(inArray(meetings.pageId, [...pageIds]));
  return new Map(rows.map((row) => [row.pageId, row.organizer]));
}

async function suggestedCountsOf(db: Executor, pageIds: readonly string[]) {
  if (pageIds.length === 0) return new Map<string, number>();
  const rows = await db
    .select({
      pageId: taskOrigins.meetingPageId,
      count: sql<number>`count(*)`.mapWith(Number),
    })
    .from(taskOrigins)
    .innerJoin(tasks, eq(tasks.id, taskOrigins.taskId))
    .where(and(inArray(taskOrigins.meetingPageId, [...pageIds]), eq(tasks.status, 'suggested')))
    .groupBy(taskOrigins.meetingPageId);
  return new Map(rows.flatMap((row) => (row.pageId === null ? [] : [[row.pageId, row.count]])));
}

export async function meetingLines(
  db: Executor,
  actor: Principal,
  filter: MeetingFilter,
  at: Date,
): Promise<MeetingLine[]> {
  const input = {
    jdArea: filter.jdArea,
    entityPageId: filter.entityPageId,
    from: filter.from.toISOString(),
    to: filter.to.toISOString(),
    limit: LIMIT,
  };
  const summaries = await listMeetings(db, actor, input, at);
  const ids = summaries.map((summary) => summary.pageId);
  const entityIds = summaries.flatMap((summary) =>
    summary.entityPageId === null ? [] : [summary.entityPageId],
  );
  const [organizers, counts, titles] = await Promise.all([
    organizersOf(db, ids),
    suggestedCountsOf(db, ids),
    titlesOf(db, actor, entityIds, at),
  ]);
  const lines = summaries.map((summary) => ({
    ...summary,
    entityTitle: summary.entityPageId === null ? null : (titles.get(summary.entityPageId) ?? null),
    organizerPersonId: organizers.get(summary.pageId) ?? null,
    suggested: counts.get(summary.pageId) ?? 0,
  }));
  if (!filter.mine) return lines;
  return lines.filter((line) => line.organizerPersonId === actor.personId);
}
