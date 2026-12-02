import type { ValidationContext, Validator } from './context.ts';
import { evidenceSettled } from './evidence-settled.ts';
import { fixKeepsPurpose, fixSizeCap } from './fix.ts';
import { learningAttached } from './learning-attached.ts';

export const FIX_VALIDATORS = ['fix_size_cap', 'fix_keeps_purpose'] as const;

export const validatorRegistry: ReadonlyMap<string, Validator> = new Map<string, Validator>([
  ['learning_attached', learningAttached],
  ['fix_size_cap', fixSizeCap],
  ['fix_keeps_purpose', fixKeepsPurpose],
  ['evidence_settled', evidenceSettled],
]);

export function runValidators(
  keys: readonly string[],
  context: ValidationContext,
): readonly string[] {
  return keys.flatMap((key) => {
    const validator = validatorRegistry.get(key);
    return validator === undefined ? [`unknown_validator: ${key}`] : validator(context);
  });
}
