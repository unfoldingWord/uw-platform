import type {
  GateView,
  Harness,
  HarnessEvent,
  ItemState,
  ShadowComparison,
  Stage,
} from '@uw/contracts';
import type { Caller } from '../caller.ts';
import { gateView } from '../gates/view.ts';
import type { KernelOutcome } from '../outcome.ts';
import type { Ports } from '../ports.ts';
import { overview, type AssistantOverview, type OverviewInput } from '../assistants/overview.ts';
import { readOnly } from '../store-read.ts';
import type { PageFacts, StoreTransaction } from '../store-ports.ts';
import type { ReadableAreas } from '@uw/core/acl';
import { agentsView, type AgentsView } from './agents.ts';
import { runsView, runView, type RunInput, type RunsView, type RunView } from './runs.ts';
import { boardView } from './board.ts';
import { creatableAreas } from './creatable.ts';
import { delegatedMerges, type DelegatedMergeList } from './delegated-merges.ts';
import { stageControls, type StageControlsView } from './controls.ts';
import { workflowDraft, type WorkflowDraftView } from './draft.ts';
import { flowCards, type FlowCard } from './cards.ts';
import { flowView } from './flow.ts';
import { frameCounts, type FrameCounts } from './frame.ts';
import {
  dailyView,
  lastEventsView,
  myItemsView,
  refusalsView,
  type DailyPoint,
  type MyItems,
} from './look.ts';
import { holdsOf, type Holds } from './holds.ts';
import { itemHistoryView, type ItemHistoryRead } from './item-history.ts';
import { decidableGates, decideAbility, gateDecided, workflowGates } from './gates.ts';
import { planeList } from './plane-list.ts';
import { planeTotals } from './plane.ts';
import { pageView } from './page.ts';
import { personaView, type PersonaDashboard } from './persona.ts';
import { playByPlay, type PlayInput } from './play.ts';
import { queuesView } from './queues.ts';
import { shadowComparison } from './shadow.ts';
import { harnessCursor, harnessCursors, readableHarnesses } from './readable.ts';
import type {
  BoardInput,
  BoardView,
  DecideAbility,
  WorkflowFlow,
  GateList,
  HarnessCursor,
  PlaneIndicator,
  PlaneRow,
  PlaneTotals,
  PlayByPlay,
  Queues,
  Waiting,
} from './types.ts';
import { waitingOn } from './waiting.ts';
import { silences, type Silence } from '../alarms/silence.ts';

type ReadOptions = { readonly at: Date };
type ScopedOptions = { readonly at?: Date; readonly harnessIds?: readonly string[] };
type ViewPorts = Pick<Ports, 'clock' | 'githubFacts' | 'grants' | 'store'>;
type Gate = { readonly harness: Harness; readonly stage: Stage; readonly item: ItemState };

export type ViewReads = {
  harnesses(caller: Caller, options?: ReadOptions): Promise<readonly Harness[]>;
  myAssistant(caller: Caller, input: OverviewInput): Promise<KernelOutcome<AssistantOverview>>;
  frame(caller: Caller, options?: ReadOptions): Promise<FrameCounts>;
  queues(caller: Caller, options?: ReadOptions): Promise<Queues>;
  creatableAreas(caller: Caller, options?: ReadOptions): Promise<ReadableAreas>;
  daily(
    caller: Caller,
    input: { readonly harnessId: string | null },
    options?: ReadOptions,
  ): Promise<readonly DailyPoint[]>;
  lastEvents(
    caller: Caller,
    input: { readonly itemIds: readonly string[] },
    options?: ReadOptions,
  ): Promise<readonly HarnessEvent[]>;
  itemHistory(
    caller: Caller,
    input: { readonly harnessId: string },
    options?: ReadOptions,
  ): Promise<KernelOutcome<ItemHistoryRead>>;
  refusals(
    caller: Caller,
    input: { readonly itemIds: readonly string[] },
    options?: ReadOptions,
  ): Promise<readonly HarnessEvent[]>;
  mine(caller: Caller, options?: ReadOptions): Promise<MyItems>;
  flow(
    caller: Caller,
    input: { readonly harnessId: string },
    options?: ReadOptions,
  ): Promise<KernelOutcome<WorkflowFlow>>;
  flowCards(caller: Caller, options?: ReadOptions): Promise<readonly FlowCard[]>;
  board(
    caller: Caller,
    input: BoardInput,
    options?: ReadOptions,
  ): Promise<KernelOutcome<BoardView>>;
  gates(caller: Caller, options?: ReadOptions): Promise<GateList>;
  workflowGates(
    caller: Caller,
    input: { readonly harnessId: string },
    options?: ReadOptions,
  ): Promise<GateList>;
  delegatedMerges(caller: Caller, options?: ReadOptions): Promise<DelegatedMergeList>;
  gate(
    caller: Caller,
    input: { readonly itemId: string },
    options?: ReadOptions,
  ): Promise<KernelOutcome<GateView>>;
  decideAbility(caller: Caller, gate: Gate, options?: ReadOptions): DecideAbility;
  workflowDraft(
    caller: Caller,
    input: { readonly harnessId: string },
    options?: ReadOptions,
  ): Promise<KernelOutcome<WorkflowDraftView | null>>;
  stageControls(
    caller: Caller,
    input: { readonly harnessId: string },
    options?: ReadOptions,
  ): Promise<KernelOutcome<StageControlsView>>;
  agents(
    caller: Caller,
    input: { readonly harnessId: string },
    options?: ReadOptions,
  ): Promise<KernelOutcome<AgentsView>>;
  runs(
    caller: Caller,
    input: { readonly harnessId: string },
    options?: ReadOptions,
  ): Promise<KernelOutcome<RunsView>>;
  run(caller: Caller, input: RunInput, options?: ReadOptions): Promise<KernelOutcome<RunView>>;
  shadow(
    caller: Caller,
    input: { readonly harnessId: string },
    options?: ReadOptions,
  ): Promise<KernelOutcome<ShadowComparison>>;
  decided(
    caller: Caller,
    input: { readonly itemId: string },
    options?: ReadOptions,
  ): Promise<boolean>;
  waitingOn(caller: Caller, options?: ReadOptions): Promise<Waiting>;
  silence(options?: ScopedOptions): Promise<readonly Silence[]>;
  holds(options?: ScopedOptions): Promise<Holds>;
  playByPlay(
    caller: Caller,
    input: PlayInput,
    options?: ReadOptions,
  ): Promise<KernelOutcome<PlayByPlay>>;
  cursor(
    caller: Caller,
    input: { readonly harnessId: string },
    options?: ReadOptions,
  ): Promise<number>;
  cursors(caller: Caller, options?: ReadOptions): Promise<readonly HarnessCursor[]>;
  persona(
    caller: Caller,
    input: { readonly pageId: string },
    options?: ReadOptions,
  ): Promise<KernelOutcome<PersonaDashboard>>;
  page(
    caller: Caller,
    input: { readonly pageId: string },
    options?: ReadOptions,
  ): Promise<KernelOutcome<PageFacts>>;
  planeTotals(options?: ReadOptions): Promise<PlaneTotals>;
  planeList(
    caller: Caller,
    indicator: PlaneIndicator,
    options?: ReadOptions,
  ): Promise<readonly PlaneRow[]>;
};

function personaOf(ports: ViewPorts, caller: Caller, pageId: string, at: Date) {
  return readOnly(ports.store, (tx) => personaView(ports, tx, caller, pageId, at));
}

function mergesOf(ports: ViewPorts, caller: Caller, at: Date) {
  return readOnly(ports.store, (tx) => delegatedMerges(ports, tx, caller, at));
}

function withinOf(options?: ScopedOptions): ReadonlySet<string> | null {
  return options?.harnessIds === undefined ? null : new Set(options.harnessIds);
}

function scopedReads(ports: ViewPorts): Pick<ViewReads, 'silence' | 'holds'> {
  const at = (options?: ScopedOptions): Date => options?.at ?? ports.clock.now();
  return {
    silence: (options) =>
      readOnly(ports.store, (tx) => silences(ports, tx, at(options), withinOf(options))),
    holds: (options) =>
      readOnly(ports.store, (tx) => holdsOf(ports, tx, at(options), withinOf(options))),
  };
}

function frameRead(
  ports: ViewPorts,
): Pick<
  ViewReads,
  | 'frame'
  | 'queues'
  | 'daily'
  | 'lastEvents'
  | 'itemHistory'
  | 'refusals'
  | 'mine'
  | 'flowCards'
  | 'creatableAreas'
> {
  const at = (options?: ReadOptions): Date => options?.at ?? ports.clock.now();
  const read = <T>(work: (tx: StoreTransaction) => Promise<T>) => readOnly(ports.store, work);
  return {
    daily: (caller, input, options) =>
      read((tx) => dailyView(ports, tx, caller, { harnessId: input.harnessId, at: at(options) })),
    lastEvents: (caller, input, options) =>
      read((tx) => lastEventsView(ports, tx, caller, { itemIds: input.itemIds, at: at(options) })),
    itemHistory: (caller, input, options) =>
      read((tx) =>
        itemHistoryView(ports, tx, caller, { harnessId: input.harnessId, at: at(options) }),
      ),
    refusals: (caller, input, options) =>
      read((tx) => refusalsView(ports, tx, caller, { itemIds: input.itemIds, at: at(options) })),
    mine: (caller, options) => read((tx) => myItemsView(ports, tx, caller, at(options))),
    flowCards: (caller, options) => read((tx) => flowCards(ports, tx, caller, at(options))),
    queues: (caller, options) => read((tx) => queuesView(ports, tx, caller, at(options))),
    creatableAreas: (caller, options) =>
      read((tx) => creatableAreas(ports, tx, caller, at(options))),
    frame: (caller, options) => {
      const at = options?.at ?? ports.clock.now();
      return readOnly(ports.store, (tx) => frameCounts(ports, tx, caller, at));
    },
  };
}

function gateLists(
  ports: ViewPorts,
): Pick<
  ViewReads,
  'gates' | 'workflowGates' | 'workflowDraft' | 'stageControls' | 'agents' | 'runs' | 'run'
> {
  const at = (options?: ReadOptions): Date => options?.at ?? ports.clock.now();
  const read = <T>(work: (tx: StoreTransaction) => Promise<T>) => readOnly(ports.store, work);
  return {
    gates: (caller, options) => read((tx) => decidableGates(ports, tx, caller, at(options))),
    workflowGates: (caller, input, options) =>
      read((tx) => workflowGates(ports, tx, caller, input.harnessId, at(options))),
    workflowDraft: (caller, input, options) =>
      read((tx) => workflowDraft(ports, tx, caller, input.harnessId, at(options))),
    stageControls: (caller, input, options) =>
      read((tx) => stageControls(ports, tx, caller, input.harnessId, at(options))),
    agents: (caller, input, options) =>
      read((tx) => agentsView(ports, tx, caller, input.harnessId, at(options))),
    runs: (caller, input, options) =>
      read((tx) => runsView(ports, tx, caller, input.harnessId, at(options))),
    run: (caller, input, options) => read((tx) => runView(ports, tx, caller, input, at(options))),
  };
}

export function createViewReads(ports: ViewPorts): ViewReads {
  const instant = (options?: ReadOptions): Date => options?.at ?? ports.clock.now();
  const { store } = ports;
  return {
    harnesses: (caller, options) => {
      const at = instant(options);
      return readOnly(store, (tx) => readableHarnesses(ports, tx, caller, at));
    },
    myAssistant: (caller, input) => overview(ports, caller, input),
    ...frameRead(ports),
    flow: (caller, input, options) => {
      const at = instant(options);
      return readOnly(store, (tx) => flowView(ports, tx, caller, input.harnessId, at));
    },
    board: (caller, input, options) => {
      const at = instant(options);
      return readOnly(store, (tx) => boardView(ports, tx, caller, input, at));
    },
    ...gateLists(ports),
    delegatedMerges: (caller, options) => mergesOf(ports, caller, instant(options)),
    gate: (caller, input, options) => gateView(ports, caller, input, { at: instant(options) }),
    shadow: (caller, input, options) => shadowComparison(ports, caller, input, instant(options)),
    decideAbility: (caller, gate, options) => decideAbility(caller.actor, gate, instant(options)),
    decided: (caller, { itemId }, options) =>
      readOnly(store, (tx) => gateDecided(ports, tx, caller, itemId, instant(options))),
    waitingOn: (caller, options) =>
      readOnly(store, (tx) => waitingOn(ports, tx, caller, instant(options))),
    ...scopedReads(ports),
    playByPlay: (caller, input, options) => {
      const at = instant(options);
      return readOnly(store, (tx) => playByPlay(ports, tx, caller, input, at));
    },
    cursor: (caller, input, options) => {
      const at = instant(options);
      return readOnly(store, (tx) => harnessCursor(ports, tx, caller, input.harnessId, at));
    },
    cursors: (caller, options) => {
      const at = instant(options);
      return readOnly(store, (tx) => harnessCursors(ports, tx, caller, at));
    },
    persona: (caller, input, options) => personaOf(ports, caller, input.pageId, instant(options)),
    page: (caller, input, options) =>
      readOnly(store, (tx) => pageView(tx, caller, input.pageId, instant(options))),
    planeTotals: (options) => readOnly(store, (tx) => planeTotals(tx, instant(options))),
    planeList: (caller, indicator, options) => {
      const at = instant(options);
      return readOnly(store, (tx) => planeList({ ports, tx, caller, at }, indicator));
    },
  };
}
