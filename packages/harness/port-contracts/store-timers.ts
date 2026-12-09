import { expect, it } from 'vitest';
import type { Store, TimerRow } from '../ports.ts';
import { at, hour, itemOf, refusedBy, seedHarness, uid } from './store-gateway-fixtures.ts';

type TimersSubject = () => { readonly store: Store };

const bootstrapPerson = '00000000-0000-4000-8000-000000000001';
const base = 0xe100;

function timerOf(n: number, overrides: Partial<TimerRow> = {}): TimerRow {
  return {
    id: uid(base + 0x10 + n),
    harnessId: uid(base),
    persona: `agent:timed-${String(n)}`,
    every: 'day',
    atMinute: 180,
    weekday: null,
    monthDay: null,
    title: 'Daily task {date}',
    inputPageId: null,
    nextRunAt: new Date(at.getTime() + n * hour),
    lastSlot: null,
    lastItemId: null,
    setBy: bootstrapPerson,
    setAt: at,
    clearedAt: null,
    ...overrides,
  };
}

function describeDueAndAdvance(subject: TimersSubject): void {
  it('HE-14 lists live timers due by the instant in order, and an advance moves the next run', async () => {
    const result = await subject().store.transaction(async (tx) => {
      await seedHarness(tx, base, 'gateway-timers-due');
      await tx.harnessTimers.write.insert(timerOf(2));
      await tx.harnessTimers.write.insert(timerOf(1));
      await tx.harnessTimers.write.insert(timerOf(3));
      const dueAtTwo = (await tx.harnessTimers.read.due(new Date(at.getTime() + 2 * hour), 10)).map(
        (row) => row.persona,
      );
      const moved = await tx.harnessTimers.write.advance({
        id: uid(base + 0x11),
        nextRunAt: new Date(at.getTime() + 30 * hour),
        lastSlot: new Date(at.getTime() + hour),
        lastItemId: uid(base + 0x70),
      });
      const afterAdvance = (
        await tx.harnessTimers.read.due(new Date(at.getTime() + 2 * hour), 10)
      ).map((row) => row.persona);
      const advanced = await tx.harnessTimers.read.byId(uid(base + 0x11));
      return { dueAtTwo, moved, afterAdvance, lastItemId: advanced?.lastItemId ?? null };
    });
    expect(result).toEqual({
      dueAtTwo: ['agent:timed-1', 'agent:timed-2'],
      moved: true,
      afterAdvance: ['agent:timed-2'],
      lastItemId: uid(base + 0x70),
    });
  });
}

function describeOneLivePerPersona(subject: TimersSubject): void {
  it('HE-14 keeps one live timer per persona on a workflow, and a cleared one is never due', async () => {
    const result = await subject().store.transaction(async (tx) => {
      await seedHarness(tx, base + 0x100, 'gateway-timers-live');
      const first = timerOf(1, { id: uid(base + 0x111), harnessId: uid(base + 0x100) });
      await tx.harnessTimers.write.insert(first);
      const live =
        (await tx.harnessTimers.read.liveFor(uid(base + 0x100), first.persona))?.id ?? null;
      const cleared = await tx.harnessTimers.write.clear(first.id, at);
      const clearedTwice = await tx.harnessTimers.write.clear(first.id, at);
      const second = { ...first, id: uid(base + 0x112) };
      await tx.harnessTimers.write.insert(second);
      const listed = (await tx.harnessTimers.read.forHarness(uid(base + 0x100))).map(
        (row) => row.id,
      );
      const due = (await tx.harnessTimers.read.due(new Date(at.getTime() + 2 * hour), 10))
        .filter((row) => row.harnessId === uid(base + 0x100))
        .map((row) => row.id);
      return { live, cleared, clearedTwice, listed, due };
    });
    expect(result).toEqual({
      live: uid(base + 0x111),
      cleared: true,
      clearedTwice: false,
      listed: [uid(base + 0x112)],
      due: [uid(base + 0x112)],
    });
  });
}

function describeReservations(subject: TimersSubject): void {
  it('HE-14 reserves each timed item for its persona and finds the newest one still open for the persona', async () => {
    const harnessId = uid(base + 0x200);
    const result = await subject().store.transaction(async (tx) => {
      await seedHarness(tx, base + 0x200, 'gateway-timers-reserved');
      const timer = timerOf(1, { id: uid(base + 0x211), harnessId });
      await tx.harnessTimers.write.insert(timer);
      await tx.harnessItems.write.insert(itemOf(base + 0x200, 1, { gateStatus: 'done' }), at);
      await tx.harnessItems.write.insert(itemOf(base + 0x200, 2), at);
      await tx.harnessItems.write.insert(itemOf(base + 0x200, 3), at);
      const reserve = (n: number, persona: string) =>
        tx.harnessTimers.write.reserve({
          itemId: uid(base + 0x200 + 10 + n),
          harnessId,
          timerId: timer.id,
          persona,
          slot: new Date(at.getTime() + n * hour),
        });
      await reserve(1, 'agent:timed-1');
      await reserve(2, 'agent:timed-1');
      const among = await tx.harnessTimers.read.reservedAmong(harnessId, [
        uid(base + 0x200 + 12),
        uid(base + 0x200 + 13),
      ]);
      const none = await tx.harnessTimers.read.reservedAmong(harnessId, []);
      const open = await tx.harnessTimers.read.openFor(harnessId, 'agent:timed-1');
      const other = await tx.harnessTimers.read.openFor(harnessId, 'agent:timed-2');
      return { among, none, open: open?.itemId ?? null, other };
    });
    expect(result).toEqual({
      among: [
        {
          itemId: uid(base + 0x200 + 12),
          harnessId,
          timerId: uid(base + 0x211),
          persona: 'agent:timed-1',
          slot: new Date(at.getTime() + 2 * hour),
        },
      ],
      none: [],
      open: uid(base + 0x200 + 12),
      other: null,
    });
  });
}

function describeReservationHarness(subject: TimersSubject): void {
  it('HE-14 refuses a reservation that names an item on another workflow', async () => {
    const own = uid(base + 0x300);
    const refusal = await refusedBy(async (tx) => {
      await seedHarness(tx, base + 0x300, 'gateway-timers-own');
      await seedHarness(tx, base + 0x400, 'gateway-timers-other');
      const timer = timerOf(1, { id: uid(base + 0x311), harnessId: own });
      await tx.harnessTimers.write.insert(timer);
      await tx.harnessItems.write.insert(itemOf(base + 0x400, 1), at);
      await tx.harnessTimers.write.reserve({
        itemId: uid(base + 0x400 + 11),
        harnessId: own,
        timerId: timer.id,
        persona: timer.persona,
        slot: at,
      });
    }, subject().store);
    expect([refusal?.code, refusal?.constraint]).toEqual([
      '23503',
      'harness_timer_items_item_in_harness',
    ]);
  });
}

export function describeTimers(subject: TimersSubject): void {
  describeDueAndAdvance(subject);
  describeOneLivePerPersona(subject);
  describeReservations(subject);
  describeReservationHarness(subject);
}
