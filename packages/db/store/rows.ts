import {
  capabilityWordSchema,
  costBasisSchema,
  delegableTierSchema,
  engineSchema,
  eventSchema,
  gateDecisionSchema,
  identitySchema,
  harnessSchema,
  itemStateSchema,
  runFailureSchema,
  runHibernationSchema,
  runOutcomeSchema,
  runShapeSchema,
  runStepRecordSchema,
  stageSchema,
  type Harness,
  type HarnessEvent,
  type ItemState,
  type Stage,
} from '@uw/contracts';
import type {
  delegations,
  gateDecisions,
  harnessEvents,
  harnessItems,
  harnessRuns,
  harnessStages,
  harnesses,
} from '../schema.ts';
import type { Delegation, GateDecisionRow, RunRow } from './types.ts';

export function toHarness(row: typeof harnesses.$inferSelect): Harness {
  return harnessSchema.parse({
    id: row.id,
    key: row.key,
    title: row.title,
    template: row.template,
    jdArea: row.jdArea,
    repository: row.repository,
    hostedBuilderEnabled: row.hostedBuilderEnabled,
    paused: row.paused,
    shadow: row.shadow,
    externalReviewerIdentities: row.externalReviewerIdentities,
    frozen: row.frozen,
    freezeAllow: row.freezeAllow,
    requiredChecks: row.requiredChecks,
    protectedPaths: row.protectedPaths,
    fixClaim: row.fixClaim,
    botAuthors: row.botAuthors,
    personId: row.personId,
    budgetMonthlyMinor: row.budgetMonthlyMinor,
  });
}

export function toStage(row: typeof harnessStages.$inferSelect): Stage {
  return stageSchema.parse({
    id: row.id,
    harnessId: row.harnessId,
    key: row.key,
    title: row.title,
    position: row.position,
    bracket: row.bracket,
    agentPickup: row.agentPickup,
    exitGate: row.exitGate,
    connector: row.connector,
    wipLimit: row.wipLimit,
    instructionsPageId: row.instructionsPageId,
    validators: row.validators,
    feeds: row.feeds,
    paused: row.paused,
  });
}

function issueOf(row: typeof harnessItems.$inferSelect) {
  if (row.issueRepo === null || row.issueNumber === null || row.issueGithubId === null) return null;
  return { repo: row.issueRepo, number: row.issueNumber, githubId: row.issueGithubId };
}

export function toItemState(row: typeof harnessItems.$inferSelect, stageKey: string): ItemState {
  return itemStateSchema.parse({
    itemId: row.id,
    harnessId: row.harnessId,
    stageKey,
    title: row.title,
    pageId: row.pageId,
    priority: row.priority,
    due: row.due,
    holder: row.claimedBy,
    claimantKind: row.claimantKind,
    delegationId: row.delegationId,
    leaseExpiresAt: row.leaseExpires?.toISOString() ?? null,
    gateStatus: row.gateStatus,
    gateTarget: row.gateTarget,
    branchState: row.branchState,
    expectedHead: row.expectedHead,
    riskTier: row.riskTier,
    riskDomains: row.riskDomains,
    pullRequest:
      row.prRepo === null || row.prNumber === null
        ? null
        : { repo: row.prRepo, number: row.prNumber },
    issue: issueOf(row),
    zulipTopic: row.zulipTopic,
    epic: row.epic,
    blockedBy: row.blockedBy,
    heldSince: row.heldSince?.toISOString() ?? null,
  });
}

export function toEvent(row: typeof harnessEvents.$inferSelect): HarnessEvent {
  return eventSchema.parse({
    eventId: row.id,
    harnessId: row.harnessId,
    itemId: row.itemId,
    name: row.name,
    at: row.at.toISOString(),
    actor: row.actor,
    evidence: row.evidence,
    traceId: row.traceId,
    requestId: row.requestId,
    position: row.position,
  });
}

export function toDelegation(row: typeof delegations.$inferSelect): Delegation {
  return {
    id: row.id,
    personId: row.personId,
    persona: identitySchema.parse(row.persona),
    harnessId: row.harnessId,
    capability: capabilityWordSchema.parse(row.capability),
    maxTier: row.maxTier === null ? null : delegableTierSchema.parse(row.maxTier),
    grantedAt: row.grantedAt,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    lapsedAt: row.lapsedAt,
    supersedes: row.supersedes,
  };
}

export function toGateDecision(row: typeof gateDecisions.$inferSelect): GateDecisionRow {
  return {
    id: row.id,
    harnessId: row.harnessId,
    itemId: row.itemId,
    stageId: row.stageId,
    actor: identitySchema.parse(row.actor),
    agentActor: row.agentActor === null ? null : identitySchema.parse(row.agentActor),
    delegationId: row.delegationId,
    decision: gateDecisionSchema.parse(row.decision),
    reason: row.reason,
    evidence: eventSchema.shape.evidence.parse(row.evidence),
    traceId: row.traceId,
    decidedAt: row.decidedAt,
  };
}

const runSteps = runStepRecordSchema.array();

function textsOf(value: unknown, column: string): string[] {
  if (!Array.isArray(value)) throw new TypeError(`harness_runs.${column} is not an array`);
  return value.map((entry: unknown) => {
    if (typeof entry !== 'string') throw new TypeError(`harness_runs.${column} holds a non-string`);
    return entry;
  });
}

export function toRun(row: typeof harnessRuns.$inferSelect): RunRow {
  return {
    ...row,
    persona: identitySchema.parse(row.persona),
    runShape: runShapeSchema.parse(row.runShape),
    engine: engineSchema.parse(row.engine),
    steps: runSteps.parse(row.steps),
    costBasis: costBasisSchema.parse(row.costBasis),
    outcome: runOutcomeSchema.parse(row.outcome),
    hibernatedFor: runHibernationSchema.nullable().parse(row.hibernatedFor),
    failure: runFailureSchema.nullable().parse(row.failure),
    gates: textsOf(row.gates, 'gates'),
    prompts: textsOf(row.prompts, 'prompts'),
  };
}
