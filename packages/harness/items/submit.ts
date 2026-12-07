import {
  eventEvidenceSchemas,
  type ExitGate,
  type Harness,
  type HarnessEvent,
  type ItemState,
  type Stage,
  type submitToGateResultSchema,
} from '@uw/contracts';
import { allowed, isAgent } from '../access.ts';
import type { Caller } from '../caller.ts';
import { accepted, refused, type KernelOutcome, type Refused } from '../outcome.ts';
import { factsFailure } from '../gates/facts-failure.ts';
import { fullSha, sameRepository } from '../github/identifiers.ts';
import type { Ports, PullRequestFacts, PullRequestRef, StoreTransaction } from '../ports.ts';
import { readLedger, type LedgerReader } from '../ledger/read.ts';
import { endRunDrafts } from '../runs/ends.ts';
import { noteGateMet } from '../runs/gates-met.ts';
import { needsPullRequest, runValidators } from '../validators/registry.ts';
import type { Attachment } from '../validators/context.ts';
import { attachedPageIds } from '../validators/learning-attached.ts';
import { attachedPlanIds } from '../validators/plan-attached.ts';
import { fixRefusal, readFixDiffs, unreadFix, type FixDiffs } from './fix-submit.ts';
import { attachWithin, isAttachRefusal } from './learning.ts';
import { riskDraft } from './submit-risk.ts';
import { expireLapsedLease, leaseLapsed } from './leases.ts';
import {
  draft,
  readAllEvents,
  recordContext,
  recordItemEvents,
  type EventDraft,
  type RecordContext,
} from './record.ts';
import { holdsClaim } from './release.ts';
import { pausedRefusal } from './paused.ts';
import { heldStanding } from './run-steps.ts';
import { actingPrincipal, isRefusal, recordDelegationRequired } from '../delegations/acting.ts';
import {
  agentInFlightRefusal,
  delegatedPreRead,
  delegationRequiredAtShip,
  shipUnderDelegation,
  type DelegatedRead,
} from '../gates/delegated-ship.ts';
import { redRoundsAfter } from '../runs/rounds.ts';
import {
  exitDrafts,
  isOccasionalTweak,
  loopBack,
  loopCovered,
  resolveExit,
  unattendedLoop,
  type Exit,
} from './transitions.ts';

type SubmitToGateResult = (typeof submitToGateResultSchema.options)[number];
type SubmitPorts = Pick<Ports, 'clock' | 'githubFacts' | 'grants' | 'ids' | 'store'>;

export type SubmitChange = { readonly pullRequest: PullRequestRef; readonly head: string };

export type SubmitInput = {
  readonly itemId: string;
  readonly to: string | null;
  readonly evidence: HarnessEvent['evidence'];
  readonly change: SubmitChange | null;
  readonly attach?: readonly string[];
};

export type Submitted = {
  readonly item: ItemState;
  readonly result: SubmitToGateResult;
  readonly failures: readonly string[];
};

type Decision = {
  readonly result: SubmitToGateResult;
  readonly drafts: readonly EventDraft[];
  readonly failures: readonly string[];
};

type Submission = {
  readonly item: ItemState;
  readonly harness: Harness;
  readonly facts: PullRequestFacts | null;
  readonly stages: readonly Stage[];
  readonly stage: Stage;
  readonly exit: Exit;
  readonly tweak: boolean;
  readonly input: SubmitInput;
  readonly attaching: readonly Attachment[];
  readonly reader: LedgerReader;
};

type Command = {
  readonly caller: Caller;
  readonly input: SubmitInput;
  readonly facts: PullRequestFacts | null;
  readonly checked: PullRequestFacts | null;
  readonly lent: DelegatedRead | null;
  readonly fix: FixDiffs | null;
  readonly at: Date;
};

type GateHandler = (tx: StoreTransaction, submission: Submission) => Promise<Decision>;

function submittedDraft(submission: Submission, result: SubmitToGateResult): EventDraft {
  const { stage, exit, input } = submission;
  return draft('submitted_to_gate', {
    stage: stage.key,
    result,
    to: exit.kind === 'loop' ? exit.to.key : null,
    expectedHead: input.change?.head ?? null,
    pullRequest: input.change?.pullRequest ?? null,
    evidence: input.evidence,
  });
}

function withNormalisedHead(input: SubmitInput): SubmitInput | null {
  if (input.change === null) return input;
  const given = input.change.head;
  const head = given === given.trim() ? fullSha(given) : null;
  return head === null
    ? null
    : { ...input, change: { pullRequest: input.change.pullRequest, head } };
}

async function passThrough(_tx: StoreTransaction, submission: Submission): Promise<Decision> {
  if (submission.tweak) return parkedTweak(submission, []);
  return {
    result: 'advanced',
    drafts: [submittedDraft(submission, 'advanced'), ...exitDrafts(submission.exit)],
    failures: [],
  };
}

async function runChecks(tx: StoreTransaction, submission: Submission): Promise<Decision> {
  const { item, stage } = submission;
  const { attaching } = submission;
  const events = await readAllEvents(tx, item.harnessId, item.itemId);
  const pageIds = [...attachedPageIds(events, attaching), ...attachedPlanIds(events)];
  const facts = await tx.pages.read.facts(pageIds);
  const pages = new Map(facts.map((page) => [page.id, page]));
  const ledger = await readLedger(tx, item.itemId, submission.reader);
  const pullRequest = {
    facts: submission.facts,
    change: submission.input.change,
    harness: submission.harness,
  };
  const failures = runValidators(stage.validators, {
    item,
    events,
    pages,
    attaching,
    ledger,
    pullRequest,
    byPerson: !isAgent(submission.reader.actor),
  });
  if (failures.length > 0) {
    return {
      result: 'checks_failed',
      drafts: [
        submittedDraft(submission, 'checks_failed'),
        draft('checks_failed', { stage: stage.key, failures: [...failures] }),
        ...(await sentBack(tx, submission, { events, failures })),
      ],
      failures,
    };
  }
  const passed = draft('checks_passed', { stage: stage.key, validators: stage.validators });
  if (submission.tweak) return parkedTweak(submission, [passed]);
  return {
    result: 'advanced',
    drafts: [submittedDraft(submission, 'advanced'), passed, ...exitDrafts(submission.exit)],
    failures: [],
  };
}

const redFailures: ReadonlySet<string> = new Set([
  'checks_green: checks_not_green',
  'checks_green: required_check_never_ran',
]);

type Failed = { readonly events: readonly HarnessEvent[]; readonly failures: readonly string[] };

async function sentBack(
  tx: StoreTransaction,
  submission: Submission,
  { events, failures }: Failed,
): Promise<readonly EventDraft[]> {
  const { item, stage, stages, reader } = submission;
  const loopTo = loopBack(stages, stage);
  const red = failures.some((failure) => redFailures.has(failure));
  if (!red || loopTo === null || !loopCovered(reader.actor, item.delegationId)) return [];
  const { rounds, exhausted } = redRoundsAfter(events, { stageKey: stage.key, loopTo: loopTo.key });
  if (!exhausted) {
    return [
      draft('loop_edge_taken', { from: stage.key, to: loopTo.key, reason: 'checks_not_green' }),
    ];
  }
  const delegation =
    item.delegationId === null ? null : await tx.delegations.read.byId(item.delegationId);
  if (delegation === null) return [];
  return [
    draft('handed_to_person', {
      personId: delegation.personId,
      why: 'review_rounds_exhausted',
      rounds,
    }),
  ];
}

function parkedTweak(submission: Submission, after: readonly EventDraft[]): Decision {
  return {
    result: 'parked',
    drafts: [submittedDraft(submission, 'parked'), ...after],
    failures: [],
  };
}

async function park(_tx: StoreTransaction, submission: Submission): Promise<Decision> {
  return { result: 'parked', drafts: [submittedDraft(submission, 'parked')], failures: [] };
}

async function awaitReview(_tx: StoreTransaction, submission: Submission): Promise<Decision> {
  const { holder } = submission.item;
  return {
    result: 'awaiting_review',
    drafts: [
      submittedDraft(submission, 'awaiting_review'),
      ...(holder === null ? [] : [draft('item_released', { holder })]),
    ],
    failures: [],
  };
}

const gates: ReadonlyMap<ExitGate, GateHandler> = new Map<ExitGate, GateHandler>([
  ['none', passThrough],
  ['checks', runChecks],
  ['human_approval', park],
]);

type Chosen = { readonly handler: GateHandler } | Refused;

type Choosing = {
  readonly item: ItemState;
  readonly stage: Stage;
  readonly context: RecordContext;
};

async function unreadFixOf(tx: StoreTransaction, item: ItemState): Promise<FixDiffs | null> {
  if (item.delegationId === null) return null;
  const delegation = await tx.delegations.read.byId(item.delegationId);
  return delegation?.capability === 'fix' ? unreadFix : null;
}

async function handlerOf(tx: StoreTransaction, command: Command, scene: Choosing): Promise<Chosen> {
  const diffs = command.fix ?? (await unreadFixOf(tx, scene.item));
  if (diffs !== null) {
    const unfit = await fixRefusal(tx, { ...scene, diffs, facts: command.facts });
    return unfit ?? { handler: awaitReview };
  }
  const handler = gates.get(scene.stage.exitGate);
  if (handler === undefined)
    return refused('malformed_command', { exitGate: scene.stage.exitGate });
  return { handler };
}

type Standing = {
  readonly caller: Caller;
  readonly item: ItemState;
  readonly harness: Harness;
  readonly stage: Stage;
  readonly context: RecordContext;
};

async function notHolderRefusal(
  tx: StoreTransaction,
  ports: SubmitPorts,
  { caller, item, harness, context }: Standing,
): Promise<Refused> {
  const acting = await actingPrincipal(ports, tx, { caller, harness, delegationId: null, context });
  const permitted = !isRefusal(acting) && allowed(acting, 'write', harness, context.at);
  return permitted ? refused('not_holder', { itemId: item.itemId }) : notPermitted(item);
}

async function standingRefusal(
  tx: StoreTransaction,
  ports: SubmitPorts,
  standing: Standing,
): Promise<Refused | null> {
  const { caller, item, context } = standing;
  const holds = await holdsClaim(tx, item, caller.actor, {
    itemId: item.itemId,
    delegationId: item.delegationId,
  });
  if (!holds) return notHolderRefusal(tx, ports, standing);
  const held = await heldStanding(tx, ports, context, { caller, item });
  if (held?.reason === 'delegation_required') {
    return recordDelegationRequired(tx, context, item.itemId, standing.stage.key);
  }
  if (held !== null) return held;
  if (leaseLapsed(item, context.at)) {
    await expireLapsedLease(tx, context, item);
    return refused('lease_expired', { itemId: item.itemId, leaseExpiresAt: item.leaseExpiresAt });
  }
  return null;
}

function notPermitted(item: ItemState): Refused {
  return refused('not_permitted', { harnessId: item.harnessId });
}

function repositoryRefusal(input: SubmitInput, harness: Harness): Refused | null {
  if (input.change === null || sameRepository(input.change.pullRequest.repo, harness.repository)) {
    return null;
  }
  return refused('not_permitted', { why: 'repository_mismatch' });
}

async function attachments(
  tx: StoreTransaction,
  { item, harness }: { readonly item: ItemState; readonly harness: Harness },
  pageIds: readonly string[],
): Promise<readonly Attachment[] | Refused> {
  if (pageIds.length === 0) return [];
  const earlier = new Set(attachedPageIds(await readAllEvents(tx, item.harnessId, item.itemId)));
  const attaching: Attachment[] = [];
  for (const pageId of pageIds.filter((id) => !earlier.has(id))) {
    const attached = await attachWithin(tx, harness, pageId);
    if (isAttachRefusal(attached)) return attached;
    attaching.push(eventEvidenceSchemas.learning_attached.parse(attached.evidence));
  }
  return attaching;
}

type SubmitScene = {
  readonly item: ItemState;
  readonly harness: Harness;
  readonly stages: readonly Stage[];
  readonly stage: Stage;
};

async function submitScene(tx: StoreTransaction, itemId: string): Promise<SubmitScene | Refused> {
  const item = await tx.harnessItems.read.lock(itemId);
  if (item === null) return refused('item_not_found', { itemId });
  const harness = await tx.harnesses.read.byId(item.harnessId);
  if (harness === null) return refused('harness_not_found', { harnessId: item.harnessId });
  const stages = await tx.harnessStages.read.forHarness(harness.id);
  const stage = stages.find((entry) => entry.key === item.stageKey);
  if (stage === undefined) return refused('stage_not_found', { stage: item.stageKey });
  return { item, harness, stages, stage };
}

async function submitGuards(
  tx: StoreTransaction,
  ports: SubmitPorts,
  standing: Standing,
  input: SubmitInput,
): Promise<Refused | null> {
  const { caller, harness, stage } = standing;
  return (
    pausedRefusal(caller, harness, stage) ??
    (await agentInFlightRefusal(tx, caller, standing)) ??
    (await standingRefusal(tx, ports, standing)) ??
    (await delegationRequiredAtShip(tx, standing)) ??
    repositoryRefusal(input, harness)
  );
}

async function submitIn(
  ports: SubmitPorts,
  tx: StoreTransaction,
  command: Command,
): Promise<KernelOutcome<Submitted>> {
  const { caller, input, at } = command;
  const scene = await submitScene(tx, input.itemId);
  if ('status' in scene) return scene;
  const { item, harness, stages, stage } = scene;
  const context = recordContext(ports, caller, at);
  const denied = await submitGuards(tx, ports, { caller, item, harness, stage, context }, input);
  if (denied !== null) return denied;
  const attaching = await attachments(tx, { item, harness }, input.attach ?? []);
  if ('status' in attaching) return attaching;
  const exit = resolveExit(stages, stage, input.to);
  if (exit === null) return refused('transition_not_allowed', { from: stage.key, to: input.to });
  if (unattendedLoop(exit, caller.actor, item.delegationId)) {
    return recordDelegationRequired(tx, context, item.itemId, stage.key);
  }
  const chosen = await handlerOf(tx, command, { item, stage, context });
  if ('status' in chosen) return chosen;
  const tweak = isOccasionalTweak(exit);
  const reader = { actor: caller.actor, at };
  const facts = command.checked;
  const submission = {
    item,
    harness,
    facts,
    stages,
    stage,
    exit,
    tweak,
    input,
    attaching,
    reader,
  };
  const decision = await chosen.handler(tx, submission);
  const recording = { command, scene, context, decision, attaching };
  const recorded = await recordSubmission(tx, recording);
  return accepted(await delegatedAfter(ports, tx, { ...recording, recorded }));
}

type Recording = {
  readonly command: Command;
  readonly scene: SubmitScene;
  readonly context: RecordContext;
  readonly decision: Decision;
  readonly attaching: readonly Attachment[];
};

async function recordSubmission(tx: StoreTransaction, recording: Recording): Promise<ItemState> {
  const { command, scene, context, decision, attaching } = recording;
  const { item, stage } = scene;
  const ending = await submittedRun(tx, { item, stage, decision, at: command.at });
  const recorded = await recordItemEvents(tx, context, item.itemId, [
    ...riskDraft(command.facts, command.input.change, item),
    ...attaching.map((attachment) => draft('learning_attached', attachment)),
    ...decision.drafts,
    ...ending,
  ]);
  return recorded.item;
}

async function delegatedAfter(
  ports: SubmitPorts,
  tx: StoreTransaction,
  after: Recording & { readonly recorded: ItemState },
): Promise<Submitted> {
  const { command, scene, context, decision, recorded } = after;
  const { delegationId } = scene.item;
  const read = command.lent;
  const lent = { ...scene, item: recorded, caller: command.caller, context };
  const shipped =
    read === null || delegationId === null
      ? null
      : await shipUnderDelegation(ports, tx, { ...lent, delegationId, read });
  const failures = shipped?.failures ?? decision.failures;
  return { item: shipped?.item ?? recorded, result: decision.result, failures };
}

type Outcome = {
  readonly item: ItemState;
  readonly stage: Stage;
  readonly decision: Decision;
  readonly at: Date;
};

async function submittedRun(
  tx: StoreTransaction,
  { item, stage, decision, at }: Outcome,
): Promise<readonly EventDraft[]> {
  await noteGateMet(tx, item, stage.key);
  if (decision.result === 'checks_failed') return [];
  const ending = await endRunDrafts(tx, item, { outcome: 'completed', result: 'submitted', at });
  return ending.drafts;
}

type FactsRead = { readonly facts: PullRequestFacts | null } | { readonly refusal: Refused };

type FactsTarget = { readonly repository: string | null; readonly ref: PullRequestRef | null };

async function heldPullRequest(
  tx: StoreTransaction,
  item: ItemState,
  harness: Harness,
): Promise<PullRequestRef | null> {
  if (item.pullRequest === null) return null;
  const stages = await tx.harnessStages.read.forHarness(harness.id);
  const stage = stages.find((entry) => entry.key === item.stageKey);
  const wanted = stage?.exitGate === 'checks' && needsPullRequest(stage.validators);
  return wanted ? item.pullRequest : null;
}

async function factsTarget(ports: SubmitPorts, input: SubmitInput): Promise<FactsTarget> {
  return ports.store.transaction(async (tx) => {
    const item = await tx.harnessItems.read.byId(input.itemId);
    const harness = item === null ? null : await tx.harnesses.read.byId(item.harnessId);
    if (item === null || harness === null) return { repository: null, ref: null };
    const ref = input.change?.pullRequest ?? (await heldPullRequest(tx, item, harness));
    return { repository: harness.repository, ref };
  });
}

async function readFacts(ports: SubmitPorts, input: SubmitInput): Promise<FactsRead> {
  const { repository, ref } = await factsTarget(ports, input);
  if (ref === null || !sameRepository(ref.repo, repository)) return { facts: null };
  try {
    return { facts: await ports.githubFacts.pullRequest(ref) };
  } catch (error) {
    return { refusal: factsFailure(error) };
  }
}

export async function submit(
  ports: SubmitPorts,
  caller: Caller,
  input: SubmitInput,
): Promise<KernelOutcome<Submitted>> {
  const normalised = withNormalisedHead(input);
  if (normalised === null) {
    return refused('malformed_command', { head: input.change?.head ?? null });
  }
  const read = await readFacts(ports, normalised);
  if ('refusal' in read) return read.refusal;
  const lent = await delegatedPreRead(ports, caller, normalised.itemId);
  if (lent !== null && 'status' in lent) return lent;
  const facts = normalised.change === null ? null : read.facts;
  const fix = await readFixDiffs(ports, normalised.itemId, normalised.change, facts);
  const command = {
    caller,
    input: normalised,
    facts,
    checked: read.facts,
    lent,
    fix,
    at: ports.clock.now(),
  };
  return ports.store.transaction((tx) => submitIn(ports, tx, command));
}
