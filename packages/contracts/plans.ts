import { z } from 'zod';
import { riskDomainsSchema, riskTierSchema } from './closed-sets.ts';

const distinct = <T>(values: readonly T[]) => new Set(values).size === values.length;
const planText = z
  .string()
  .max(4000)
  .refine((value) => value.trim().length > 0, 'not blank');
const planFile = z
  .string()
  .min(1)
  .max(300)
  .refine((value) => !/[\r\n]/.test(value), 'one line');

export const PLAN_FILE_LIMIT = 100;

export const planReportSchema = z.strictObject({
  changes: planText,
  files: z.array(planFile).min(1).max(PLAN_FILE_LIMIT).refine(distinct, 'each file once'),
  proof: planText,
  riskTier: riskTierSchema,
  riskDomains: riskDomainsSchema,
});
export type PlanReport = z.infer<typeof planReportSchema>;

export const planFrontmatterSchema = z.strictObject({
  item: z.uuid(),
  risk_tier: riskTierSchema,
  risk_domains: riskDomainsSchema,
  files: z.array(planFile).max(PLAN_FILE_LIMIT).refine(distinct, 'each file once'),
});
export type PlanFrontmatter = z.infer<typeof planFrontmatterSchema>;
