import { createAssistantCommands, type AssistantCommands } from './assistants/index.ts';
import { createDelegationCommands, type DelegationCommands } from './delegations/commands.ts';
import { createDraftCommands, type DraftCommands } from './stages/drafts/commands.ts';
import { createGateCommands, type GateCommands } from './gates/commands.ts';
import { wakingGrants, wakingStore } from './hub-wakes.ts';
import { createEventReads, type EventReads } from './items/events.ts';
import { createItemCommands, type ItemCommands } from './items/commands.ts';
import { unsetKernelSettings, type KernelSettings } from './kernel-settings.ts';
import { replay } from './items/fold.ts';
import { createRepairCommands, type RepairCommands } from './items/repair.ts';
import { createMeasurementCommands, type MeasurementCommands } from './measurements/commands.ts';
import type { Ports } from './ports.ts';
import { notifyCommitted, type AfterCommit } from './notify/after-commit.ts';
import { createKernelReads, type KernelReads } from './reads/index.ts';
import { createBreakerCommands, type BreakerCommands } from './runs/breaker.ts';
import { createRunCommands, type RunCommands } from './runs/commands.ts';
import { createStageCommands, type StageCommands } from './stages/commands.ts';
import { createTimerCommands, type TimerCommands } from './timers/commands.ts';
import { templateProperty } from './template-property.ts';
import { createViewReads, type ViewReads } from './views/index.ts';
import { walk, type WalkPath, type WalkStage } from './walk.ts';
import { createAlarmCommands, type AlarmCommands } from './alarms/commands.ts';

export type KernelHealth = { readonly now: Date; readonly appliedMigrations: readonly number[] };

export type Kernel = {
  readonly walk: (stages: readonly WalkStage[]) => WalkPath[];
  readonly templateProperty: typeof templateProperty;
  readonly replay: typeof replay;
  readonly events: EventReads;
  readonly reads: KernelReads;
  readonly views: ViewReads;
  readonly items: ItemCommands;
  readonly repair: RepairCommands;
  readonly stages: StageCommands;
  readonly drafts: DraftCommands;
  readonly delegations: DelegationCommands;
  readonly gates: GateCommands;
  readonly measurements: MeasurementCommands;
  readonly runs: RunCommands;
  readonly timers: TimerCommands;
  readonly breaker: BreakerCommands;
  readonly alarms: AlarmCommands;
  readonly assistants: AssistantCommands;
  readonly health: () => Promise<KernelHealth>;
};

export function livePorts(ports: Ports): Ports {
  const wiring: { notify: AfterCommit } = { notify: async () => undefined };
  const live: Ports = {
    ...ports,
    store: wakingStore(ports.store, ports.hub, (events) => wiring.notify(events)),
    grants: wakingGrants(ports.grants),
  };
  wiring.notify = notifyCommitted(live);
  return live;
}

export function createKernel(ports: Ports, settings: KernelSettings = unsetKernelSettings): Kernel {
  const live = livePorts(ports);
  return {
    walk,
    templateProperty,
    replay,
    events: createEventReads(live),
    reads: createKernelReads(live),
    views: createViewReads(live),
    items: createItemCommands(live),
    repair: createRepairCommands(live),
    stages: createStageCommands(live),
    drafts: createDraftCommands(live),
    delegations: createDelegationCommands(live),
    gates: createGateCommands(live),
    measurements: createMeasurementCommands(live),
    runs: createRunCommands(live),
    timers: createTimerCommands(live),
    breaker: createBreakerCommands(live),
    alarms: createAlarmCommands(live),
    assistants: createAssistantCommands(live, settings),
    health: async () => ({
      now: live.clock.now(),
      appliedMigrations: await live.store.appliedMigrations(),
    }),
  };
}
