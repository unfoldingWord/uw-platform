import { and, desc, eq, inArray, ne } from 'drizzle-orm';
import type { AnyExecutor } from '../any-database.ts';
import { harnessItems, harnessTimerItems } from '../schema.ts';
import type { TimerItem } from './types.ts';

function toTimerItem(row: typeof harnessTimerItems.$inferSelect): TimerItem {
  return {
    itemId: row.itemId,
    harnessId: row.harnessId,
    timerId: row.timerId,
    persona: row.persona,
    slot: row.slot,
  };
}

export async function reservedAmong(
  executor: AnyExecutor,
  harnessId: string,
  itemIds: readonly string[],
): Promise<readonly TimerItem[]> {
  if (itemIds.length === 0) return [];
  const rows = await executor
    .select()
    .from(harnessTimerItems)
    .where(
      and(
        eq(harnessTimerItems.harnessId, harnessId),
        inArray(harnessTimerItems.itemId, [...itemIds]),
      ),
    );
  return rows.map(toTimerItem);
}

export async function openFor(
  executor: AnyExecutor,
  harnessId: string,
  persona: string,
): Promise<TimerItem | null> {
  const rows = await executor
    .select({ reserved: harnessTimerItems })
    .from(harnessTimerItems)
    .innerJoin(harnessItems, eq(harnessItems.id, harnessTimerItems.itemId))
    .where(
      and(
        eq(harnessTimerItems.harnessId, harnessId),
        eq(harnessTimerItems.persona, persona),
        ne(harnessItems.gateStatus, 'done'),
      ),
    )
    .orderBy(desc(harnessTimerItems.slot))
    .limit(1);
  return rows[0] ? toTimerItem(rows[0].reserved) : null;
}

export async function reserve(executor: AnyExecutor, item: TimerItem): Promise<void> {
  await executor.insert(harnessTimerItems).values({ ...item });
}
