import { timerEverySchema } from '@uw/contracts';
import { and, asc, eq, isNull, lte } from 'drizzle-orm';
import type { AnyExecutor } from '../any-database.ts';
import { harnessTimers } from '../schema.ts';
import { refusing } from './refusal.ts';
import { openFor, reserve, reservedAmong } from './timer-items.ts';
import type { TimerAdvance, TimerRow, TimersGateway } from './types.ts';

const READ_MOST = 200;

function toTimer(row: typeof harnessTimers.$inferSelect): TimerRow {
  return {
    id: row.id,
    harnessId: row.harnessId,
    persona: row.persona,
    every: timerEverySchema.parse(row.every),
    atMinute: row.atMinute,
    weekday: row.weekday,
    monthDay: row.monthDay,
    title: row.title,
    inputPageId: row.inputPageId,
    nextRunAt: row.nextRunAt,
    lastSlot: row.lastSlot,
    lastItemId: row.lastItemId,
    setBy: row.setBy,
    setAt: row.setAt,
    clearedAt: row.clearedAt,
  };
}

function bounded(limit: number): number {
  if (!Number.isInteger(limit) || limit < 1 || limit > READ_MOST) {
    throw new RangeError(`a timer read holds 1 to ${READ_MOST} timers, not ${limit}`);
  }
  return limit;
}

async function byId(executor: AnyExecutor, timerId: string) {
  const rows = await executor
    .select()
    .from(harnessTimers)
    .where(eq(harnessTimers.id, timerId))
    .for('update');
  return rows[0] ? toTimer(rows[0]) : null;
}

async function liveFor(executor: AnyExecutor, harnessId: string, persona: string) {
  const rows = await executor
    .select()
    .from(harnessTimers)
    .where(
      and(
        eq(harnessTimers.harnessId, harnessId),
        eq(harnessTimers.persona, persona),
        isNull(harnessTimers.clearedAt),
      ),
    );
  return rows[0] ? toTimer(rows[0]) : null;
}

async function forHarness(executor: AnyExecutor, harnessId: string) {
  const rows = await executor
    .select()
    .from(harnessTimers)
    .where(and(eq(harnessTimers.harnessId, harnessId), isNull(harnessTimers.clearedAt)))
    .orderBy(asc(harnessTimers.persona))
    .limit(READ_MOST);
  return rows.map(toTimer);
}

async function due(executor: AnyExecutor, at: Date, limit: number) {
  const rows = await executor
    .select()
    .from(harnessTimers)
    .where(and(isNull(harnessTimers.clearedAt), lte(harnessTimers.nextRunAt, at)))
    .orderBy(asc(harnessTimers.nextRunAt), asc(harnessTimers.id))
    .limit(bounded(limit));
  return rows.map(toTimer);
}

async function clear(executor: AnyExecutor, timerId: string, at: Date): Promise<boolean> {
  const updated = await executor
    .update(harnessTimers)
    .set({ clearedAt: at })
    .where(and(eq(harnessTimers.id, timerId), isNull(harnessTimers.clearedAt)))
    .returning({ id: harnessTimers.id });
  return updated.length === 1;
}

async function advance(executor: AnyExecutor, change: TimerAdvance): Promise<boolean> {
  const updated = await executor
    .update(harnessTimers)
    .set({
      nextRunAt: change.nextRunAt,
      lastSlot: change.lastSlot,
      ...(change.lastItemId === null ? {} : { lastItemId: change.lastItemId }),
    })
    .where(and(eq(harnessTimers.id, change.id), isNull(harnessTimers.clearedAt)))
    .returning({ id: harnessTimers.id });
  return updated.length === 1;
}

export function bindTimers(executor: AnyExecutor): TimersGateway {
  return {
    read: {
      byId: (timerId) => byId(executor, timerId),
      liveFor: (harnessId, persona) => liveFor(executor, harnessId, persona),
      forHarness: (harnessId) => forHarness(executor, harnessId),
      due: (at, limit) => due(executor, at, limit),
      reservedAmong: (harnessId, itemIds) => reservedAmong(executor, harnessId, itemIds),
      openFor: (harnessId, persona) => openFor(executor, harnessId, persona),
    },
    write: {
      insert: (row) =>
        refusing(async () => {
          await executor.insert(harnessTimers).values({ ...row });
        }),
      clear: (timerId, at) => refusing(() => clear(executor, timerId, at)),
      advance: (change) => refusing(() => advance(executor, change)),
      reserve: (item) => refusing(() => reserve(executor, item)),
    },
  };
}
