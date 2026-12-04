import type { ItemState } from '@uw/contracts';
import { pullRequestInput, usableHead, type PullRequestInput } from '../gates/ship-input.ts';
import { declarationWithinLimit } from '../github/declaration.ts';
import { fullSha } from '../github/identifiers.ts';
import { checksNotGreen, noReviewerApproval, requiredCheckNeverRan } from '../ship-rule.ts';
import type { PullRequestContext, ValidationContext } from './context.ts';

type Judged = { readonly item: ItemState; readonly pull: PullRequestContext };

function effectiveItem(item: ItemState, pull: PullRequestContext): ItemState {
  const { change } = pull;
  if (change === null) return item;
  return { ...item, pullRequest: change.pullRequest, expectedHead: change.head };
}

function judged(context: ValidationContext): Judged | null {
  const pull = context.pullRequest ?? null;
  if (pull === null) return null;
  return { item: effectiveItem(context.item, pull), pull };
}

function inputOf({ item, pull }: Judged): PullRequestInput {
  return pullRequestInput({ facts: pull.facts, item, harness: pull.harness });
}

function declaredFailure(found: Judged | null): string | null {
  if (found === null || found.item.pullRequest === null) return 'no_pull_request';
  const { facts, harness } = found.pull;
  if (facts === null) return 'facts_unavailable';
  const head = usableHead(facts, found.item, harness);
  const declared = found.item.expectedHead === null ? null : fullSha(found.item.expectedHead);
  if (head === null || declared === null || head !== declared) return 'head_not_pushed';
  return declarationWithinLimit(facts.declaration) === null ? 'declaration_missing' : null;
}

export function pullRequestDeclared(context: ValidationContext): readonly string[] {
  const failure = declaredFailure(judged(context));
  return failure === null ? [] : [`pull_request_declared: ${failure}`];
}

type Check = PullRequestInput['checks'][number];

function counted(input: PullRequestInput): readonly Check[] {
  const head = input.pullRequest?.head ?? null;
  const onHead = input.checks.filter((check) => check.headSha === head);
  if (input.requiredChecks.length === 0) return onHead;
  return onHead.filter((check) =>
    input.requiredChecks.some(
      (required) => required.name === check.name && required.app === check.app,
    ),
  );
}

function notGreenReason(input: PullRequestInput): string {
  const checks = counted(input);
  const red = checks.some((check) => check.conclusion !== null && check.conclusion !== 'success');
  const pending = checks.length === 0 || checks.some((check) => check.conclusion === null);
  return !red && pending ? 'checks_pending' : 'checks_not_green';
}

function checksFailure(found: Judged | null): string | null {
  if (found === null || found.item.pullRequest === null) return 'no_pull_request';
  const input = inputOf(found);
  if (input.pullRequest === null) return 'facts_unavailable';
  if (checksNotGreen(input)) return notGreenReason(input);
  return requiredCheckNeverRan(input) ? 'required_check_never_ran' : null;
}

export function checksGreen(context: ValidationContext): readonly string[] {
  const failure = checksFailure(judged(context));
  return failure === null ? [] : [`checks_green: ${failure}`];
}

function approvalFailure(found: Judged | null): string | null {
  if (found === null || found.item.pullRequest === null) return 'no_pull_request';
  const input = inputOf(found);
  if (input.pullRequest === null) return 'facts_unavailable';
  return noReviewerApproval({ ...input, override: false }) ? 'no_reviewer_approval' : null;
}

export function reviewerApprovedHead(context: ValidationContext): readonly string[] {
  const failure = approvalFailure(judged(context));
  return failure === null ? [] : [`reviewer_approved_head: ${failure}`];
}
