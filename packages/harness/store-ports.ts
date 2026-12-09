import type {
  CapabilityWord,
  CostBasis,
  DraftStage,
  DelegableTier,
  Engine,
  EventEvidence,
  EventName,
  BreakerLevel,
  GateDecision,
  Harness,
  HarnessEvent,
  Identity,
  ItemState,
  NewHarnessEvent,
  PageStatus,
  PageType,
  PrincipalKind,
  RunFailure,
  RunHibernation,
  RunOutcome,
  RunShape,
  RunStepRecord,
  Stage,
} from '@uw/contracts';
import type {
  AssistantBindingsGateway,
  AssistantBudgetsGateway,
  AssistantStaleTurn,
  AssistantStaleTurnQuery,
  AssistantLedgerQuery,
  AssistantMonthQuery,
  AssistantMonthSpend,
  AssistantEffectsGateway,
  AssistantHoldsGateway,
  AssistantPairingCodesGateway,
  AssistantRemindersGateway,
  AssistantRequestsGateway,
  AssistantSettingsGateway,
} from './store-ports-assistants.ts';

import type { AssistantAccountsGateway } from './store-ports-accounts.ts';
import type { AssistantProposalsGateway } from './store-ports-proposals.ts';
import type { TimersGateway } from './store-ports-timers.ts';

export type * from './store-ports-assistants.ts';
export type * from './store-ports-accounts.ts';
export type * from './store-ports-proposals.ts';
export type * from './store-ports-timers.ts';

type DataSourceKind = EventEvidence['measurement_recorded']['source'];

export type ItemClaim = {
  readonly itemId: string;
  readonly holder: Identity;
  readonly claimantKind: PrincipalKind;
  readonly delegationId: string | null;
  readonly leaseExpiresAt: Date | null;
  readonly at: Date;
};
export type PageFacts = {
  readonly id: string;
  readonly type: PageType;
  readonly status: PageStatus;
  readonly jdArea: string;
  readonly title: string;
  readonly bodyMd: string;
  readonly frontmatter: Readonly<Record<string, unknown>>;
  readonly version: number;
};
export type StagePosition = { readonly id: string; readonly position: number };
export type PullRequestKey = { readonly repo: string; readonly number: number };
export type StageCursor = { readonly priority: number; readonly itemId: string };
export type StagePage = { readonly after: StageCursor | null; readonly limit: number };

export type HarnessesGateway = {
  readonly read: {
    byId(harnessId: string): Promise<Harness | null>;
    byKey(key: string): Promise<Harness | null>;
    byRepository(repository: string): Promise<Harness | null>;
    byPerson(personId: string): Promise<Harness | null>;
    list(): Promise<readonly Harness[]>;
  };
  readonly write: {
    insert(harness: Harness, at: Date): Promise<void>;
    setPaused(harnessId: string, paused: boolean): Promise<boolean>;
    setHostedBuilder(harnessId: string, enabled: boolean): Promise<boolean>;
    setShadow(harnessId: string, shadow: boolean): Promise<boolean>;
    setFixClaim(harnessId: string, enabled: boolean): Promise<boolean>;
    setBudget(harnessId: string, monthlyMinor: number | null): Promise<boolean>;
    setTitle(harnessId: string, title: string): Promise<boolean>;
    setFreeze(harnessId: string, frozen: boolean, allow: readonly string[]): Promise<boolean>;
    setTemplate(harnessId: string, from: string, to: string): Promise<boolean>;
  };
};
export type HarnessStagesGateway = {
  readonly read: {
    forHarness(harnessId: string): Promise<readonly Stage[]>;
    namesInstructions(pageId: string): Promise<boolean>;
  };
  readonly write: {
    insert(stage: Stage): Promise<void>;
    update(stage: Stage): Promise<boolean>;
    reposition(harnessId: string, positions: readonly StagePosition[]): Promise<void>;
    remove(stageId: string): Promise<boolean>;
  };
};
export type WorkflowDraftRow = {
  readonly harnessId: string;
  readonly holderPersonId: string;
  readonly startedAt: Date;
  readonly touchedAt: Date;
  readonly revision: number;
  readonly stages: readonly DraftStage[];
  readonly base: readonly Stage[];
};
export type HeldDraft = WorkflowDraftRow & { readonly holderName: string };

export type WorkflowDraftsGateway = {
  readonly read: {
    forHarness(harnessId: string): Promise<HeldDraft | null>;
  };
  readonly write: {
    put(draft: WorkflowDraftRow): Promise<void>;
    remove(harnessId: string): Promise<boolean>;
  };
};
export type OpenCount = { readonly harnessId: string; readonly open: number };
export type DayCount = { readonly day: string; readonly count: number };
export type HarnessDayCount = DayCount & { readonly harnessId: string };

export type HarnessItemsGateway = {
  readonly read: {
    byId(itemId: string): Promise<ItemState | null>;
    byIssue(githubId: number): Promise<ItemState | null>;
    byPullRequest(harnessId: string, pullRequest: PullRequestKey): Promise<ItemState | null>;
    lock(itemId: string): Promise<ItemState | null>;
    forHarness(harnessId: string): Promise<readonly ItemState[]>;
    heldInStage(harnessId: string, stageKey: string, at: Date): Promise<number>;
    openInStage(
      harnessId: string,
      stageKey: string,
      page: StagePage,
    ): Promise<readonly ItemState[]>;
    lowestOpenPriority(harnessId: string, stageKey: string): Promise<number | null>;
    lapsedLeases(at: Date, limit: number): Promise<readonly string[]>;
    parked(harnessId: string, limit: number): Promise<readonly ItemState[]>;
    openFor(harnessId: string, limit: number): Promise<readonly ItemState[]>;
    openCounts(harnessIds: readonly string[]): Promise<readonly OpenCount[]>;
    parkedSince(harnessIds: readonly string[]): Promise<readonly Date[]>;
    claimedBy(identity: string, limit: number): Promise<readonly ItemState[]>;
    byIds(itemIds: readonly string[]): Promise<readonly ItemState[]>;
  };
  readonly write: {
    insert(item: ItemState, at: Date): Promise<void>;
    claim(claim: ItemClaim): Promise<boolean>;
    project(item: ItemState): Promise<void>;
  };
};
export type PersonaActivation = {
  readonly pageId: string;
  readonly expectedVersion: number;
  readonly editSource: Identity;
  readonly traceId: string;
};
export type PageTitle = { readonly id: string; readonly title: string };
export type PlanWrite = {
  readonly pageId: string;
  readonly itemId: string;
  readonly jdArea: string;
  readonly slug: string;
  readonly title: string;
  readonly frontmatter: Readonly<Record<string, unknown>>;
  readonly bodyMd: string;
  readonly editSource: Identity;
  readonly traceId: string;
};
export type PagesGateway = {
  readonly read: {
    facts(pageIds: readonly string[]): Promise<readonly PageFacts[]>;
    staleLearnings(today: string, limit: number): Promise<readonly PageFacts[]>;
    contradictions(limit: number): Promise<readonly PageFacts[]>;
    platformFor(jdArea: string): Promise<PageFacts | null>;
    skillsFor(jdArea: string): Promise<readonly PageTitle[]>;
    personasOf(harnessId: string): Promise<readonly PageFacts[]>;
    ledgerFor(itemId: string): Promise<PageFacts | null>;
    planFor(itemId: string): Promise<PageFacts | null>;
  };
  readonly write: {
    activatePersona(activation: PersonaActivation): Promise<PageFacts | null>;
    writePlan(plan: PlanWrite): Promise<PageFacts>;
  };
};
export type PersonaRow = {
  readonly identity: Identity;
  readonly harnessId: string;
  readonly pageId: string;
  readonly activatedVersion: number;
};
export type PersonasGateway = {
  readonly read: {
    byIdentity(identity: Identity): Promise<PersonaRow | null>;
    active(identity: Identity, harnessId: string): Promise<PageFacts | null>;
    activatedPage(pageId: string): Promise<PageFacts | null>;
    activatedVersion(pageId: string): Promise<number | null>;
  };
  readonly write: { upsert(row: PersonaRow): Promise<void> };
};
export type MeasurementRow = {
  readonly id: string;
  readonly harnessId: string;
  readonly itemId: string;
  readonly source: DataSourceKind;
  readonly name: string;
  readonly value: number;
  readonly asOf: string;
  readonly recordedAt: Date;
};
export type MeasurementsGateway = {
  readonly read: { forItem(itemId: string, limit: number): Promise<readonly MeasurementRow[]> };
  readonly write: { insert(row: MeasurementRow): Promise<void> };
};
export type BreakerEventName = `breaker_${BreakerLevel}`;
export type EventQuery = {
  readonly harnessId: string;
  readonly itemId: string | null;
  readonly after: number;
  readonly limit: number;
};
export type EventPage = { readonly events: readonly HarnessEvent[]; readonly next: number | null };
export type StageEntry = { readonly itemId: string; readonly at: Date };
export type HarnessPosition = { readonly harnessId: string; readonly position: number };
export type RecentEvents = {
  readonly since: Date;
  readonly names: readonly HarnessEvent['name'][] | null;
  readonly agentsOnly: boolean;
  readonly limit: number;
  readonly harnessIds?: readonly string[];
  readonly evidencePerson?: string;
  readonly evidenceIssue?: number;
  readonly evidencePage?: string;
};
export type PersonaEventCount = {
  readonly harnessId: string;
  readonly personaSlug: string;
  readonly names: readonly EventName[];
  readonly since: Date;
};
export type HarnessEventsGateway = {
  readonly read: {
    countForPersona(query: PersonaEventCount): Promise<ReadonlyMap<EventName, number>>;
    page(query: EventQuery): Promise<EventPage>;
    createdFor(actor: string, requestId: string): Promise<string | null>;
    latestNamed(
      names: readonly BreakerEventName[],
      harnessId: string | null,
    ): Promise<HarnessEvent | null>;
    enteredStage(harnessId: string, itemIds: readonly string[]): Promise<readonly StageEntry[]>;
    enteredStages(itemIds: readonly string[]): Promise<readonly StageEntry[]>;
    recent(query: RecentEvents): Promise<readonly HarnessEvent[]>;
    assistantLedger(query: AssistantLedgerQuery): Promise<readonly HarnessEvent[]>;
    assistantSpend(query: AssistantMonthQuery): Promise<AssistantMonthSpend>;
    assistantPoolSpend(since: Date): Promise<AssistantMonthSpend>;
    assistantStaleTurns(query: AssistantStaleTurnQuery): Promise<readonly AssistantStaleTurn[]>;
    lastPosition(harnessId: string): Promise<number>;
    lastPositions(harnessIds: readonly string[]): Promise<readonly HarnessPosition[]>;
    latestForItems(
      itemIds: readonly string[],
      names?: readonly EventName[],
    ): Promise<readonly HarnessEvent[]>;
  };
  readonly write: { append(events: readonly NewHarnessEvent[]): Promise<readonly HarnessEvent[]> };
};

export type Delegation = {
  readonly id: string;
  readonly personId: string;
  readonly persona: Identity;
  readonly harnessId: string;
  readonly capability: CapabilityWord;
  readonly maxTier: DelegableTier | null;
  readonly grantedAt: Date;
  readonly expiresAt: Date;
  readonly revokedAt: Date | null;
  readonly lapsedAt: Date | null;
  readonly supersedes: string | null;
};
export type NamedDelegation = Delegation & { readonly grantedByName: string };
export type DelegationFilter = {
  readonly personId: string | null;
  readonly persona: string | null;
  readonly harnessId: string | null;
};
export type DelegationsGateway = {
  readonly read: {
    byId(delegationId: string): Promise<Delegation | null>;
    lock(delegationId: string): Promise<Delegation | null>;
    live(filter: DelegationFilter, at: Date): Promise<readonly Delegation[]>;
    countLive(filter: DelegationFilter, at: Date): Promise<number>;
    firstLive(filter: DelegationFilter, at: Date, limit: number): Promise<readonly Delegation[]>;
    liveNamed(harnessId: string, at: Date, limit: number): Promise<readonly NamedDelegation[]>;
    lapsedFor(
      personId: string,
      since: Date,
      at: Date,
      limit: number,
    ): Promise<readonly Delegation[]>;
    expiredUnlapsed(at: Date, limit: number): Promise<readonly Delegation[]>;
  };
  readonly write: {
    insert(delegation: Delegation, traceId: string): Promise<void>;
    revoke(delegationId: string, at: Date): Promise<boolean>;
    markLapsed(delegationId: string, at: Date): Promise<boolean>;
  };
};

export type GateDecisionRow = {
  readonly id: string;
  readonly harnessId: string;
  readonly itemId: string;
  readonly stageId: string;
  readonly actor: Identity;
  readonly agentActor: Identity | null;
  readonly delegationId: string | null;
  readonly decision: GateDecision;
  readonly reason: string | null;
  readonly evidence: HarnessEvent['evidence'];
  readonly traceId: string;
  readonly decidedAt: Date;
};
export type GateDecisionsGateway = {
  readonly read: {
    forItem(itemId: string): Promise<readonly GateDecisionRow[]>;
    anyForStage(stageId: string): Promise<boolean>;
    delegatedSince(since: Date, limit: number): Promise<readonly GateDecisionRow[]>;
    decidedPerDay(harnessIds: readonly string[], since: Date): Promise<readonly DayCount[]>;
  };
  readonly write: { insert(decision: GateDecisionRow): Promise<void> };
};

export type RunRow = {
  readonly id: string;
  readonly harnessId: string;
  readonly itemId: string;
  readonly persona: Identity;
  readonly personaPageId: string | null;
  readonly delegationId: string | null;
  readonly runShape: RunShape;
  readonly engine: Engine;
  readonly model: string;
  readonly pinnedProvider: string | null;
  readonly resolvedProvider: string | null;
  readonly steps: readonly RunStepRecord[];
  readonly costMinor: number | null;
  readonly computeMinor: number | null;
  readonly costBasis: CostBasis;
  readonly traceId: string;
  readonly outcome: RunOutcome;
  readonly hibernatedFor: RunHibernation | null;
  readonly failure: RunFailure | null;
  readonly gates: readonly string[];
  readonly prompts: readonly string[];
  readonly startedAt: Date;
  readonly endedAt: Date | null;
};
export type RunSpend = {
  readonly meteredMinor: number;
  readonly computeMinor: number;
  readonly subscriptionTokens: number;
};
export type RunSpendQuery = {
  readonly harnessId: string;
  readonly persona: Identity | null;
  readonly since: Date;
  readonly until: Date | null;
};
export type ItemCost = {
  readonly itemId: string;
  readonly meteredMinor: number;
  readonly computeMinor: number;
  readonly meteredTokens: number;
  readonly subscriptionTokens: number;
};
export type RunCount = {
  readonly runShape: RunShape;
  readonly engine: Engine;
  readonly count: number;
};
export type PersonaRunQuery = {
  readonly identity: Identity;
  readonly harnessId: string;
  readonly since: Date | null;
  readonly limit: number;
};
export type PersonaDayQuery = {
  readonly identity: Identity;
  readonly harnessId: string;
  readonly since: Date;
};
export type PersonaDay = {
  readonly counts: readonly RunCount[];
  readonly meteredMinor: number;
  readonly computeMinor: number;
  readonly subscriptionTokens: number;
  readonly writes: number;
  readonly ended: number;
  readonly escalated: number;
};
export type HarnessRunsGateway = {
  readonly read: {
    forPersona(query: PersonaRunQuery): Promise<readonly RunRow[]>;
    personaDay(query: PersonaDayQuery): Promise<PersonaDay>;
    byId(runId: string): Promise<RunRow | null>;
    lock(runId: string): Promise<RunRow | null>;
    liveForItem(itemId: string): Promise<RunRow | null>;
    live(harnessId: string | null): Promise<readonly RunRow[]>;
    forItems(itemIds: readonly string[]): Promise<readonly RunRow[]>;
    startedSince(since: Date, limit: number): Promise<readonly RunRow[]>;
    recent(harnessId: string, limit: number): Promise<readonly RunRow[]>;
    failedFor(
      personId: string,
      harnessIds: readonly string[],
      since: Date,
      limit: number,
    ): Promise<readonly RunRow[]>;
    spendSince(since: Date): Promise<RunSpend>;
    spendFor(query: RunSpendQuery): Promise<RunSpend>;
    runCountsSince(since: Date): Promise<readonly RunCount[]>;
    startedPerDay(harnessIds: readonly string[], since: Date): Promise<readonly DayCount[]>;
    startedPerDayByHarness(
      harnessIds: readonly string[],
      since: Date,
    ): Promise<readonly HarnessDayCount[]>;
    costsByItem(itemIds: readonly string[]): Promise<readonly ItemCost[]>;
  };
  readonly write: {
    insert(run: RunRow): Promise<void>;
    update(run: RunRow): Promise<boolean>;
  };
};

export type StoreTransaction = {
  lock(key: string): Promise<void>;
  lockShared(key: string): Promise<void>;
  admit?(harnessIds: readonly string[]): void;
  readonly harnesses: HarnessesGateway;
  readonly harnessStages: HarnessStagesGateway;
  readonly workflowDrafts: WorkflowDraftsGateway;
  readonly harnessItems: HarnessItemsGateway;
  readonly harnessEvents: HarnessEventsGateway;
  readonly harnessRuns: HarnessRunsGateway;
  readonly gateDecisions: GateDecisionsGateway;
  readonly delegations: DelegationsGateway;
  readonly pages: PagesGateway;
  readonly personas: PersonasGateway;
  readonly measurements: MeasurementsGateway;
  readonly assistantSettings: AssistantSettingsGateway;
  readonly assistantRequests: AssistantRequestsGateway;
  readonly assistantEffects: AssistantEffectsGateway;
  readonly assistantReminders: AssistantRemindersGateway;
  readonly assistantHolds: AssistantHoldsGateway;
  readonly assistantBindings: AssistantBindingsGateway;
  readonly assistantPairingCodes: AssistantPairingCodesGateway;
  readonly assistantBudgets: AssistantBudgetsGateway;
  readonly assistantAccounts: AssistantAccountsGateway;
  readonly assistantProposals: AssistantProposalsGateway;
  readonly harnessTimers: TimersGateway;
};
