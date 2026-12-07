import type { ZodType } from 'zod';
import {
  delegatedMergeSchema,
  handOffReasonSchema,
  learningAttachedKindSchema,
  loopReasonSchema,
  personaActivationRefusalSchema,
  premiseReportSchema,
  premiseSchema,
} from './event-evidence.ts';

export const evidenceSchemaRegistry: Record<string, ZodType> = {
  'delegated-merge': delegatedMergeSchema,
  'persona-activation-refusal': personaActivationRefusalSchema,
  'learning-attached-kind': learningAttachedKindSchema,
  'hand-off-reason': handOffReasonSchema,
  'loop-reason': loopReasonSchema,
  premise: premiseSchema,
  'premise-report': premiseReportSchema,
};
