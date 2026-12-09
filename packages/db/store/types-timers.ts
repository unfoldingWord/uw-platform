import type { TimerEvery } from '@uw/contracts';

export type TimerRow = {
  readonly id: string;
  readonly harnessId: string;
  readonly persona: string;
  readonly every: TimerEvery;
  readonly atMinute: number;
  readonly weekday: number | null;
  readonly monthDay: number | null;
  readonly title: string;
  readonly inputPageId: string | null;
  readonly nextRunAt: Date;
  readonly lastSlot: Date | null;
  readonly lastItemId: string | null;
  readonly setBy: string;
  readonly setAt: Date;
  readonly clearedAt: Date | null;
};

export type TimerAdvance = {
  readonly id: string;
  readonly nextRunAt: Date;
  readonly lastSlot: Date;
  readonly lastItemId: string | null;
};

export type TimerItem = {
  readonly itemId: string;
  readonly harnessId: string;
  readonly timerId: string;
  readonly persona: string;
  readonly slot: Date;
};

export type TimersGateway = {
  readonly read: {
    byId(timerId: string): Promise<TimerRow | null>;
    liveFor(harnessId: string, persona: string): Promise<TimerRow | null>;
    forHarness(harnessId: string): Promise<readonly TimerRow[]>;
    due(at: Date, limit: number): Promise<readonly TimerRow[]>;
    reservedAmong(harnessId: string, itemIds: readonly string[]): Promise<readonly TimerItem[]>;
    openFor(harnessId: string, persona: string): Promise<TimerItem | null>;
  };
  readonly write: {
    insert(row: TimerRow): Promise<void>;
    clear(timerId: string, at: Date): Promise<boolean>;
    advance(change: TimerAdvance): Promise<boolean>;
    reserve(item: TimerItem): Promise<void>;
  };
};
