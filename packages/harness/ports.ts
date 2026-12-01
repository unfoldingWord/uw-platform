import type {
  AssistantChannel,
  ClosingRef,
  Connector,
  CostBasis,
  DeepLink,
  Engine,
  FlightCabin,
  Grant,
  IssueRef,
  ItemState,
  JdArea,
  LiveScreen,
  Principal,
  PullRequestDeclaration,
  ReadFinding,
  ReviewVerdict,
  RunShape,
  ShipRuleInput,
  VerbName,
  WakeReason,
  WebAddressRefusal,
} from '@uw/contracts';
import type { ChannelNotice, GrantHolder, WakeDelivery, ZulipDecision } from './notify/types.ts';
import type { StoreTransaction } from './store-ports.ts';

export type { DeepLink, LiveScreen, WakeReason } from '@uw/contracts';
export type {
  ChannelNotice,
  GrantHolder,
  PushDecision,
  WakeDelivery,
  ZulipDecision,
} from './notify/types.ts';
export type * from './store-ports.ts';

export type Clock = { now(): Date };

export type Ids = { next(): string };

export type Store = {
  transaction<T>(work: (tx: StoreTransaction) => Promise<T>): Promise<T>;
  read?<T>(work: (tx: StoreTransaction) => Promise<T>): Promise<T>;
  appliedMigrations(): Promise<readonly number[]>;
};

export type Grants = {
  resolve(personId: string, at: Date): Promise<readonly Grant[]>;
  resolveIn(tx: StoreTransaction, personId: string, at: Date): Promise<readonly Grant[]>;
  lockAndReread(tx: StoreTransaction, personId: string, at: Date): Promise<readonly Grant[]>;
  holders(area: JdArea, at: Date): Promise<readonly GrantHolder[]>;
};

export type PullRequestRef = NonNullable<ItemState['pullRequest']>;
export type PullRequestState = 'open' | 'closed' | 'merged';
export type CheckConclusion = NonNullable<ShipRuleInput['checks'][number]['conclusion']>;
export type CheckFact = {
  readonly checkId: number;
  readonly name: string;
  readonly headSha: string;
  readonly app: string | null;
  readonly conclusion: CheckConclusion | null;
};
export type ReviewState = 'approved' | 'changes_requested' | 'commented' | 'dismissed';
export type ReviewFact = {
  readonly reviewId: number;
  readonly reviewer: string;
  readonly commit: string;
  readonly state: ReviewState;
  readonly provider: string | null;
  readonly findings: readonly ReadFinding[];
  readonly submittedAt: Date | null;
};
export type ChangedFiles = {
  readonly head: string;
  readonly base: string;
  readonly paths: readonly string[];
};
export type HeadCommit = {
  readonly sha: string;
  readonly merge: boolean;
  readonly skipCi: boolean;
  readonly closes: readonly ClosingRef[];
};
export type BaseComparison = {
  readonly head: string;
  readonly base: string;
  readonly behindBy: number | null;
  readonly patchId: string | null;
  readonly commits: readonly HeadCommit[] | null;
  readonly patchIds: Readonly<Record<string, string>>;
};
export type PullRequestFacts = {
  readonly ref: PullRequestRef;
  readonly state: PullRequestState;
  readonly draft: boolean;
  readonly head: string;
  readonly headRef: string;
  readonly headRepo: string | null;
  readonly base: string;
  readonly baseRef: string;
  readonly defaultBranch: string;
  readonly checks: readonly CheckFact[];
  readonly reviews: readonly ReviewFact[];
  readonly files: ChangedFiles | null;
  readonly declaration: PullRequestDeclaration | null;
  readonly closes: readonly ClosingRef[] | null;
  readonly comparison: BaseComparison | null;
  readonly freshAt: Date;
};
export type DiffRange = { readonly base: string; readonly head: string };
export type DiffRead =
  | { readonly kind: 'diff'; readonly text: string; readonly bytes: number }
  | { readonly kind: 'too_large'; readonly bytes: number | null }
  | { readonly kind: 'unavailable'; readonly reason: string };
export type PullRequestAuthor = { readonly ref: PullRequestRef; readonly author: string };
export type IssueKey = { readonly repo: string; readonly number: number };
export type IssueFact = {
  readonly issue: IssueRef;
  readonly title: string;
  readonly open: boolean;
  readonly doneWhen: readonly string[];
  readonly blockedBy: readonly number[];
};
export type EpicFacts = {
  readonly epic: IssueFact;
  readonly subIssueCount: number;
  readonly subIssues: readonly IssueFact[];
};
export type GitHubFacts = {
  pullRequest(ref: PullRequestRef): Promise<PullRequestFacts | null>;
  refresh(ref: PullRequestRef): Promise<PullRequestFacts | null>;
  diff(ref: PullRequestRef, range: DiffRange, budgetBytes: number): Promise<DiffRead>;
  epic(key: IssueKey): Promise<EpicFacts | null>;
  authors(refs: readonly PullRequestRef[]): Promise<readonly PullRequestAuthor[]>;
};

export type EffectConnector = Exclude<Connector, 'none'>;
export type DecidedBase = { readonly sha: string; readonly ref: string };
export type ConnectorRequest = {
  readonly connector: EffectConnector;
  readonly harnessId: string;
  readonly itemId: string;
  readonly traceId: string;
  readonly pullRequest: PullRequestRef | null;
  readonly joined: boolean;
  readonly expectedHead: string | null;
  readonly expectedBase: DecidedBase | null;
  readonly repository: string | null;
  readonly title: string;
  readonly overrideReason: string | null;
};
export type ConnectorOutcome =
  | { readonly outcome: 'succeeded'; readonly detail: Readonly<Record<string, string>> }
  | { readonly outcome: 'refused'; readonly reason: string };
export type ReviewRequest = {
  readonly reviewer: string;
  readonly repository: string;
  readonly pullRequest: PullRequestRef;
  readonly head: string;
  readonly verdict: ReviewVerdict;
  readonly body: string;
  readonly traceId: string;
};
export type ReviewOutcome =
  | { readonly outcome: 'posted'; readonly reviewId: number }
  | { readonly outcome: 'refused'; readonly reason: string };
export type Connectors = {
  run(request: ConnectorRequest): Promise<ConnectorOutcome>;
  outcomeOf(request: ConnectorRequest): Promise<ConnectorOutcome | null>;
  review(request: ReviewRequest): Promise<ReviewOutcome>;
};
export type EffectHandler = Omit<Connectors, 'review'>;

export type ToolCall = {
  readonly callId: string;
  readonly verb: VerbName;
  readonly input: unknown;
};
export type StepTool = {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown> & { readonly type: 'object' };
};
export type StepCall = {
  readonly callId: string;
  readonly name: string;
  readonly input: unknown;
};
export type TurnMessage =
  | { readonly role: 'user'; readonly text: string }
  | {
      readonly role: 'assistant';
      readonly text: string | null;
      readonly toolCalls: readonly ToolCall[];
      readonly stepCalls?: readonly StepCall[];
    }
  | {
      readonly role: 'tool';
      readonly callId: string;
      readonly verb: VerbName;
      readonly output: unknown;
      readonly isError: boolean;
    }
  | {
      readonly role: 'step';
      readonly callId: string;
      readonly output: unknown;
      readonly isError: boolean;
    };
export type TurnUsage = {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costMicros: number | null;
  readonly costBasis: CostBasis;
};
export type Spend = {
  readonly spentMinor: number;
  readonly currency: string;
  readonly since: Date;
  readonly asOf: Date;
};
export type TurnRequest = {
  readonly engine: Engine;
  readonly model: string;
  readonly pinnedProvider: string | null;
  readonly persona: string;
  readonly instructions: string;
  readonly tools: readonly VerbName[];
  readonly messages: readonly TurnMessage[];
  readonly traceId: string;
  readonly zeroRetention?: boolean;
  readonly stepTool?: StepTool;
};
export type StopReason = 'end_turn' | 'tool_use' | 'max_tokens' | 'refused';
export type TurnResult = {
  readonly toolCalls: readonly ToolCall[];
  readonly stepCalls?: readonly StepCall[];
  readonly text: string | null;
  readonly stopReason: StopReason;
  readonly usage: TurnUsage;
  readonly resolvedProvider: string | null;
  readonly resolvedModel: string;
};
export type ModelEngine = {
  turn(request: TurnRequest): Promise<TurnResult>;
  spend(since: Date): Promise<Spend>;
};

export type PresenceQuery = {
  readonly harnessId: string;
  readonly personId: string;
  readonly screen: LiveScreen;
  readonly itemId: string | null;
};
export type Hub = {
  wake(harnessId: string): Promise<void>;
  present(query: PresenceQuery): Promise<boolean>;
};

export type WakeRecipient = { readonly personId: string; readonly present: boolean };
export type Wake = {
  readonly harnessId: string;
  readonly harnessKey: string;
  readonly harnessTitle: string;
  readonly jdArea: JdArea;
  readonly itemId: string | null;
  readonly itemRef: string | null;
  readonly topic: string;
  readonly reason: WakeReason;
  readonly link: DeepLink;
  readonly recipients: readonly WakeRecipient[];
  readonly at: Date;
  readonly traceId: string;
  readonly personal: boolean;
};
export type Notifier = {
  notify(wake: Wake): Promise<WakeDelivery>;
  announce(notice: ChannelNotice): Promise<ZulipDecision>;
};

export type DirectMessage = {
  readonly requestId: string;
  readonly effectId: string;
  readonly personId: string;
  readonly channel: AssistantChannel;
  readonly replyAddress: string;
  readonly threadKey: string | null;
  readonly text: string;
  readonly traceId: string;
  readonly sendBy: Date;
};
export type DirectDelivery =
  { readonly outcome: 'sent' } | { readonly outcome: 'not_paired' | 'dropped' | 'deadline_passed' };
export type DirectMessages = { send(message: DirectMessage): Promise<DirectDelivery> };

export type CalendarFailure = 'refused' | 'unavailable';
export type HoldMarker = { readonly harnessId: string; readonly holdId: string };
export type CalendarEntry = {
  readonly eventId: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly allDay: boolean;
  readonly title: string;
  readonly location: string;
  readonly description: string;
  readonly organisedBySelf: boolean;
  readonly attendees: number;
  readonly hold: HoldMarker | null;
};
export type CalendarWindow = { readonly personId: string; readonly from: Date; readonly to: Date };
export type CalendarListing =
  | {
      readonly outcome: 'listed';
      readonly entries: readonly CalendarEntry[];
      readonly truncated: boolean;
    }
  | { readonly outcome: CalendarFailure };
export type FreeBusyQuery = CalendarWindow & { readonly colleagues: readonly string[] };
export type BusyRange = { readonly startsAt: Date; readonly endsAt: Date };
export type FreeBusyAnswer =
  | {
      readonly outcome: 'answered';
      readonly busy: readonly BusyRange[];
      readonly unknown: readonly string[];
    }
  | { readonly outcome: 'outside_organization'; readonly addresses: readonly string[] }
  | { readonly outcome: CalendarFailure };
export type CalendarHold = HoldMarker & {
  readonly personId: string;
  readonly title: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
};
export type HoldPlacement =
  { readonly outcome: 'held'; readonly eventId: string } | { readonly outcome: CalendarFailure };
export type HoldRemoval = HoldMarker & { readonly personId: string; readonly eventId: string };
export type HoldRemoved = { readonly outcome: 'released' | 'not_own_hold' | CalendarFailure };
export type ProposalMarker = { readonly harnessId: string; readonly proposalId: string };
export type OutgoingMail = ProposalMarker & {
  readonly personId: string;
  readonly effectId: string;
  readonly to: readonly string[];
  readonly cc: readonly string[];
  readonly subject: string;
  readonly body: string;
};
export type MailSent =
  { readonly outcome: 'sent' } | { readonly outcome: CalendarFailure | 'outcome_unknown' };
export type CalendarInvite = ProposalMarker & {
  readonly personId: string;
  readonly title: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly attendees: readonly string[];
  readonly description: string;
};
export type InviteSent =
  { readonly outcome: 'invited'; readonly eventId: string } | { readonly outcome: CalendarFailure };
export type Workspace = {
  listEvents(window: CalendarWindow): Promise<CalendarListing>;
  freeBusy(query: FreeBusyQuery): Promise<FreeBusyAnswer>;
  placeHold(hold: CalendarHold): Promise<HoldPlacement>;
  removeHold(removal: HoldRemoval): Promise<HoldRemoved>;
  sendMail(mail: OutgoingMail): Promise<MailSent>;
  sendInvite(invite: CalendarInvite): Promise<InviteSent>;
};

export type PageAppend = {
  readonly pageId: string;
  readonly block: string;
  readonly requestId: string;
  readonly traceId: string;
};
export type PageAppended =
  | { readonly outcome: 'appended'; readonly version: number }
  | { readonly outcome: 'page_not_found' | 'not_permitted' | 'refused' };
export type PageAppends = {
  append(actor: Principal, append: PageAppend): Promise<PageAppended>;
};

export type ResearchFailure = 'refused' | 'unavailable';
export type WebQuery = { readonly query: string; readonly count: number };
export type WebResult = { readonly title: string; readonly url: string; readonly snippet: string };
export type WebResults =
  | { readonly outcome: 'found'; readonly results: readonly WebResult[] }
  | { readonly outcome: ResearchFailure };
export type PageRequest = { readonly url: string; readonly mayRender: boolean };
export type PageText =
  | {
      readonly outcome: 'read';
      readonly url: string;
      readonly title: string;
      readonly text: string;
      readonly truncated: boolean;
      readonly rendered: boolean;
    }
  | { readonly outcome: 'blocked'; readonly why: WebAddressRefusal }
  | { readonly outcome: 'unreadable' | ResearchFailure };
export type FlightQuery = {
  readonly origin: string;
  readonly destination: string;
  readonly departDate: string;
  readonly returnDate: string | null;
  readonly passengers: number;
  readonly cabin: FlightCabin;
};
export type FlightLeg = {
  readonly from: string;
  readonly to: string;
  readonly departAt: string;
  readonly arriveAt: string;
  readonly durationMinutes: number;
  readonly flights: readonly string[];
};
export type FlightOffer = {
  readonly airline: string;
  readonly totalMinor: number;
  readonly currency: string;
  readonly expiresAt: Date;
  readonly legs: readonly FlightLeg[];
};
export type FlightOffers =
  | { readonly outcome: 'offered'; readonly offers: readonly FlightOffer[] }
  | { readonly outcome: ResearchFailure };
export type Research = {
  search(query: WebQuery): Promise<WebResults>;
  read(request: PageRequest): Promise<PageText>;
  flights(query: FlightQuery): Promise<FlightOffers>;
};

export type RunState = 'running' | 'hibernated' | 'stopped' | 'completed' | 'failed';
export type RunAction = 'start' | 'hibernate' | 'resume' | 'stop';
export type RunStart = {
  readonly runId: string;
  readonly harnessId: string;
  readonly itemId: string;
  readonly persona: string;
  readonly runShape: RunShape;
  readonly engine: Engine;
  readonly traceId: string;
};
export type Runs = {
  start(run: RunStart): Promise<void>;
  hibernate(runId: string): Promise<void>;
  resume(runId: string): Promise<void>;
  stop(runId: string): Promise<void>;
  status(runId: string): Promise<RunState | null>;
};

export type Ports = {
  readonly clock: Clock;
  readonly ids: Ids;
  readonly store: Store;
  readonly grants: Grants;
  readonly githubFacts: GitHubFacts;
  readonly connectors: Connectors;
  readonly modelEngine: ModelEngine;
  readonly hub: Hub;
  readonly notifier: Notifier;
  readonly runs: Runs;
  readonly directMessages: DirectMessages;
  readonly workspace: Workspace;
  readonly pageAppends: PageAppends;
  readonly research: Research;
};

export type PortName = keyof Ports;

const portKeys: Readonly<Record<PortName, true>> = {
  clock: true,
  ids: true,
  store: true,
  grants: true,
  githubFacts: true,
  connectors: true,
  modelEngine: true,
  hub: true,
  notifier: true,
  runs: true,
  directMessages: true,
  workspace: true,
  pageAppends: true,
  research: true,
};

export const portNames = Object.keys(portKeys) as readonly PortName[];
