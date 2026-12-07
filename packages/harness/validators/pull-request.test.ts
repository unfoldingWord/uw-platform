import {
  ciJobSchema,
  defaultCiChecks,
  principalSchema,
  type ItemState,
  type PullRequestDeclaration,
} from '@uw/contracts';
import { describe, expect, it } from 'vitest';
import { assembleShipInput, GITHUB_ACTIONS_APP } from '../gates/ship-input.ts';
import type { CheckFact, PullRequestFacts, ReviewFact } from '../ports.ts';
import { shipRule } from '../ship-rule.ts';
import type { PullRequestContext, ValidationContext } from './context.ts';
import { runValidators } from './registry.ts';

const at = new Date('2026-12-03T09:00:00.000Z');
const ref = { repo: 'unfoldingWord/uw-platform', number: 275 };
const head = 'a'.repeat(40);
const older = 'b'.repeat(40);
const base = '0'.repeat(40);
const itemId = '00000000-0000-4000-8000-000000000501';
const harness = {
  jdArea: '80-89',
  repository: 'unfoldingWord/uw-platform',
  externalReviewerIdentities: [] as string[],
  requiredChecks: [...defaultCiChecks],
  frozen: false,
  freezeAllow: [] as string[],
  protectedPaths: [] as string[],
};

const item: ItemState = {
  itemId,
  harnessId: '00000000-0000-4000-8000-000000000502',
  stageKey: 'check',
  title: 'Retry the sync job',
  pageId: null,
  priority: 1,
  due: null,
  holder: null,
  claimantKind: null,
  delegationId: null,
  leaseExpiresAt: null,
  gateStatus: 'working',
  gateTarget: null,
  branchState: 'active',
  expectedHead: head,
  riskTier: 'standard',
  riskDomains: [],
  pullRequest: ref,
  issue: null,
  zulipTopic: null,
  epic: null,
  blockedBy: [],
  heldSince: null,
};

const declaration: PullRequestDeclaration = {
  closes: [],
  risks: 'none known',
  touches: 'the sync job',
  riskTier: 'standard',
  riskDomains: [],
};

function check(name: string, over: Partial<CheckFact> = {}): CheckFact {
  const checkId = 9200000001 + ciJobSchema.options.findIndex((job) => job === name);
  return { checkId, name, headSha: head, app: GITHUB_ACTIONS_APP, conclusion: 'success', ...over };
}

function review(over: Partial<ReviewFact> = {}): ReviewFact {
  return {
    reviewId: 9200000101,
    reviewer: 'uw-reviewer[bot]',
    commit: head,
    state: 'approved',
    provider: 'Anthropic',
    findings: [],
    submittedAt: at,
    ...over,
  };
}

const facts: PullRequestFacts = {
  ref,
  state: 'open',
  draft: false,
  head,
  headRef: `harness/${itemId}`,
  headRepo: 'unfoldingWord/uw-platform',
  base,
  baseRef: 'main',
  defaultBranch: 'main',
  checks: ciJobSchema.options.map((name) => check(name)),
  reviews: [review()],
  files: { head, base, paths: ['apps/sync/job.ts'] },
  declaration,
  closes: [],
  comparison: {
    head,
    base,
    behindBy: 0,
    patchId: '1'.repeat(64),
    commits: [{ sha: head, merge: false, skipCi: false, closes: [] }],
    patchIds: { [head]: '1'.repeat(64) },
  },
  freshAt: at,
};

type Variant = {
  readonly item?: Partial<ItemState>;
  readonly facts?: Partial<PullRequestFacts> | null;
  readonly change?: PullRequestContext['change'];
  readonly pullRequest?: null;
};

function contextOf(variant: Variant = {}): ValidationContext {
  const read = variant.facts === null ? null : { ...facts, ...variant.facts };
  const pullRequest =
    variant.pullRequest === null ? null : { facts: read, change: variant.change ?? null, harness };
  return {
    item: { ...item, ...variant.item },
    events: [],
    pages: new Map(),
    attaching: [],
    pullRequest,
  };
}

const prChecks = ['pull_request_declared', 'checks_green', 'reviewer_approved_head'];

describe('pull_request_declared', () => {
  const check = (variant: Variant) => runValidators(['pull_request_declared'], contextOf(variant));

  it('passes when the pull request is named, its head pushed and its declaration read', () => {
    expect(check({})).toEqual([]);
  });

  it('judges the pull request a first submit names before the item records it', () => {
    const first = { item: { pullRequest: null, expectedHead: null, branchState: 'none' as const } };
    expect(check(first)).toEqual(['pull_request_declared: no_pull_request']);
    expect(check({ ...first, change: { pullRequest: ref, head } })).toEqual([]);
  });

  it('fails when the facts cannot be read', () => {
    expect(check({ facts: null })).toEqual(['pull_request_declared: facts_unavailable']);
    expect(check({ pullRequest: null })).toEqual(['pull_request_declared: no_pull_request']);
  });

  it('fails when the declared head is not the pushed head', () => {
    expect(check({ change: { pullRequest: ref, head: older } })).toEqual([
      'pull_request_declared: head_not_pushed',
    ]);
    expect(check({ facts: { baseRef: 'release' } })).toEqual([
      'pull_request_declared: head_not_pushed',
    ]);
  });

  it('fails when the harness declaration does not parse', () => {
    expect(check({ facts: { declaration: null } })).toEqual([
      'pull_request_declared: declaration_missing',
    ]);
  });
});

describe('checks_green', () => {
  const check = (variant: Variant) => runValidators(['checks_green'], contextOf(variant));
  const [first = 'lint'] = ciJobSchema.options;
  const replaced = (over: Partial<CheckFact>) => ({
    checks: ciJobSchema.options.map((name) =>
      name === first ? checkOf(name, over) : checkOf(name),
    ),
  });
  const checkOf = (name: string, over: Partial<CheckFact> = {}) =>
    ({
      checkId: 9300000001,
      name,
      headSha: head,
      app: GITHUB_ACTIONS_APP,
      conclusion: 'success',
      ...over,
    }) satisfies CheckFact;

  it('passes when every required check is green on the head', () => {
    expect(check({})).toEqual([]);
  });

  it('names a check still running as pending', () => {
    expect(check({ facts: replaced({ conclusion: null }) })).toEqual([
      'checks_green: checks_pending',
    ]);
  });

  it('names a red check as not green, even while another runs', () => {
    expect(check({ facts: replaced({ conclusion: 'failure' }) })).toEqual([
      'checks_green: checks_not_green',
    ]);
  });

  it('fails when a required check never ran on the head', () => {
    const missing = { checks: facts.checks.filter((entry) => entry.name !== first) };
    expect(check({ facts: missing })).toEqual(['checks_green: required_check_never_ran']);
  });
});

describe('reviewer_approved_head', () => {
  const check = (variant: Variant) => runValidators(['reviewer_approved_head'], contextOf(variant));

  it('passes when a Reviewer identity approved the head', () => {
    expect(check({})).toEqual([]);
  });

  it('fails with no approval, an approval of another commit, or a person outside the reviewer identities', () => {
    const failed = ['reviewer_approved_head: no_reviewer_approval'];
    expect(check({ facts: { reviews: [] } })).toEqual(failed);
    expect(check({ facts: { reviews: [review({ commit: older })] } })).toEqual(failed);
    expect(check({ facts: { reviews: [review({ reviewer: 'someone' })] } })).toEqual(failed);
    expect(check({ facts: { reviews: [review({ state: 'changes_requested' })] } })).toEqual(failed);
  });
});

describe('the stage checks agree with the ship rule', () => {
  const approver = principalSchema.parse({
    identity: 'human:00000000-0000-4000-8000-000000000001',
    kind: 'person',
    personId: '00000000-0000-4000-8000-000000000001',
    email: 'rowan.test@unfoldingword.org',
    grants: [],
    interactive: true,
  });
  const [first = 'lint'] = ciJobSchema.options;
  const cases: readonly Partial<PullRequestFacts>[] = [
    {},
    { reviews: [] },
    { reviews: [review({ commit: older })] },
    {
      checks: facts.checks.map((entry) =>
        entry.name === first ? { ...entry, conclusion: null } : entry,
      ),
    },
    {
      checks: facts.checks.map((entry) =>
        entry.name === first ? { ...entry, conclusion: 'failure' } : entry,
      ),
    },
    { checks: facts.checks.filter((entry) => entry.name !== first) },
    { checks: [] },
  ];

  it.each(cases.map((over, index) => [index, over] as const))('case %i', (_index, over) => {
    const read = { ...facts, ...over };
    const ship = shipRule(
      assembleShipInput({ facts: read, item, harness, approver, at, override: false }),
    );
    const reasons = ship.verdict === 'refuse' ? ship.reasons : [];
    const failures = runValidators(prChecks, contextOf({ facts: over }));
    const checksRefused =
      reasons.includes('checks_not_green') || reasons.includes('required_check_never_ran');
    expect(failures.some((line) => line.startsWith('checks_green:'))).toBe(checksRefused);
    expect(failures.some((line) => line.startsWith('reviewer_approved_head:'))).toBe(
      reasons.includes('no_reviewer_approval'),
    );
  });
});
