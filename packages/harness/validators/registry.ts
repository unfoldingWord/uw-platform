import type { ValidationContext, Validator } from './context.ts';
import { evidenceSettled } from './evidence-settled.ts';
import { fixKeepsPurpose, fixSizeCap } from './fix.ts';
import { learningAttached } from './learning-attached.ts';
import { planAttached } from './plan-attached.ts';
import { premiseHolds } from './premise-holds.ts';
import { checksGreen, pullRequestDeclared, reviewerApprovedHead } from './pull-request.ts';

export const FIX_VALIDATORS = ['fix_size_cap', 'fix_keeps_purpose'] as const;

const PULL_REQUEST_VALIDATORS: ReadonlySet<string> = new Set([
  'pull_request_declared',
  'checks_green',
  'reviewer_approved_head',
]);

export const validatorRegistry: ReadonlyMap<string, Validator> = new Map<string, Validator>([
  ['learning_attached', learningAttached],
  ['fix_size_cap', fixSizeCap],
  ['fix_keeps_purpose', fixKeepsPurpose],
  ['evidence_settled', evidenceSettled],
  ['premise_holds', premiseHolds],
  ['plan_attached', planAttached],
  ['pull_request_declared', pullRequestDeclared],
  ['checks_green', checksGreen],
  ['reviewer_approved_head', reviewerApprovedHead],
]);

export function needsPullRequest(keys: readonly string[]): boolean {
  return keys.some((key) => PULL_REQUEST_VALIDATORS.has(key));
}

export function runValidators(
  keys: readonly string[],
  context: ValidationContext,
): readonly string[] {
  return keys.flatMap((key) => {
    const validator = validatorRegistry.get(key);
    return validator === undefined ? [`unknown_validator: ${key}`] : validator(context);
  });
}
