import { z } from 'zod';
import {
  approveAtSchema,
  capabilityWordSchema,
  engineSchema,
  evidenceLabelSchema,
  learningKindSchema,
  learningSourceSchema,
  runShapeSchema,
  type Classification,
  type OfflineEligibility,
} from './closed-sets.ts';
import { jdCategorySchema, jdIdSchema } from './areas.ts';
import { pullRequestRefSchema, repositorySchema } from './harness.ts';
import { dashboardFrontmatterSchema } from './dashboards.ts';
import { evidenceLedgerFrontmatterSchema } from './evidence-ledger.ts';
import { identitySchema, isPersonaIdentity } from './identity.ts';
import { measureFrontmatterSchema } from './measures.ts';
import { planFrontmatterSchema } from './plans.ts';
import { providerIdSchema } from './runs.ts';
import { pageStatusSchema, slugSchema, type PageType } from './pages.ts';
import {
  charterFrontmatterSchema,
  charterSections,
  decisionFrontmatterSchema,
  decisionSections,
  policyFrontmatterSchema,
} from './policies.ts';
import { impactStoryFrontmatterSchema } from './stories.ts';
import { intakeFrontmatterSchema } from './comms.ts';
import { meetingFrontmatterSchema, transcriptFrontmatterSchema } from './meetings.ts';

const text = z.string().min(1).max(2000);
const distinct = <T>(values: readonly T[]) => new Set(values).size === values.length;
const humanIdentity = identitySchema.refine((value) => value.startsWith('human:'));
const agentIdentity = identitySchema.refine(isPersonaIdentity);
const verbShaped = z
  .string()
  .regex(/^[a-z][a-z_]*$/)
  .max(64);

export const dataSourceKindSchema = z.enum(['web_analytics', 'mailing_list', 'manual']);

export const skillFrontmatterSchema = z.strictObject({
  name: slugSchema.max(64),
  description: z.string().min(1).max(1024),
});

export const learningFrontmatterSchema = z.strictObject({
  confidence: evidenceLabelSchema,
  as_of: z.iso.date(),
  supersedes: z.array(z.uuid()),
  review_by: z.iso.date().nullable(),
  contradicts: z.boolean().default(false),
  source: learningSourceSchema.default('platform'),
  pull_request: pullRequestRefSchema.nullable().default(null),
  kind: learningKindSchema.default('lesson'),
  modifies: z.array(z.uuid()).max(20).refine(distinct, 'each decision once').default([]),
});

export const personaFrontmatterSchema = z.strictObject({
  identity: agentIdentity,
  owner: humanIdentity,
  harness: z.uuid(),
  toolset: z.array(verbShaped).max(50).refine(distinct, 'a toolset names each verb once'),
  run_shape: runShapeSchema,
  engine: engineSchema,
  model: z.string().min(1).max(200),
  provider: providerIdSchema.nullable().default(null),
  budget: z.strictObject({
    monthly_minor: z.number().int().min(0),
    currency: z.string().regex(/^[A-Z]{3}$/),
  }),
  capability: capabilityWordSchema,
  approve_at: approveAtSchema.default('no_real_or_plausible'),
  requires_tools: z.array(verbShaped).max(50).refine(distinct).default([]),
  status: pageStatusSchema.default('suggested'),
});

export const productFrontmatterSchema = z.strictObject({ owner: humanIdentity, summary: text });

export const systemGoalFrontmatterSchema = z.strictObject({
  statement: text,
  measure: text,
  horizon: z.iso.date(),
});

export const productStrategyFrontmatterSchema = z.strictObject({ niche: text, hypothesis: text });

export const dataSourcesFrontmatterSchema = z.strictObject({
  sources: z
    .array(
      z.strictObject({
        name: z.string().min(1).max(200),
        kind: dataSourceKindSchema,
        url: z.url().nullable(),
      }),
    )
    .min(1),
});

export const issueFrontmatterSchema = z.strictObject({
  repo: repositorySchema,
  number: z.number().int().min(1),
  github_id: z.number().int().min(1),
  url: z.url(),
});

export type PageTypeDefinition = {
  readonly frontmatter: z.ZodType;
  readonly classification: Classification;
  readonly offlineEligibility: OfflineEligibility;
  readonly bodyProblems?: (bodyMd: string) => readonly string[];
  readonly appliesToNode?: true;
  readonly agentSuggests?: true;
};

export const platformPageSlug = 'platform';

const distinctRepositories = (values: readonly string[]) =>
  new Set(values.map((value) => value.toLowerCase())).size === values.length;

export const platformFrontmatterSchema = z.strictObject({
  dispatch_allowed: z
    .array(repositorySchema)
    .max(200)
    .refine(distinctRepositories, 'each repository once, in any case'),
});

const label = z
  .string()
  .max(60)
  .refine((value) => value.trim().length > 0, 'a label is not blank');

export const knowledgeFrontmatterSchema = z
  .strictObject({
    jd_category: jdCategorySchema,
    jd_id: jdIdSchema.nullable().default(null),
    owner: humanIdentity.nullable().default(null),
    tags: z.array(label).max(20).refine(distinct, 'each tag once').default([]),
    aliases: z.array(label).max(20).refine(distinct, 'each alias once').default([]),
    overview: z.string().max(500).default(''),
    icon: z.string().max(60).nullable().default(null),
    verified_by: humanIdentity.nullable().default(null),
    verified_until: z.iso.date().nullable().default(null),
    source_ref: z.string().min(1).max(200).nullable().default(null),
  })
  .refine(
    (value) => value.jd_id === null || value.jd_id.startsWith(`${value.jd_category}.`),
    'a JD ID starts with the page category',
  );

export type KnowledgeFrontmatter = z.infer<typeof knowledgeFrontmatterSchema>;

const internalSync = { classification: 'internal', offlineEligibility: 'sync' } as const;

export const collectionFrontmatterSchema = z.record(z.string().max(48), z.json());

export const pageTypeRegistry = {
  skill: { frontmatter: skillFrontmatterSchema, ...internalSync },
  learning: { frontmatter: learningFrontmatterSchema, ...internalSync },
  persona: { frontmatter: personaFrontmatterSchema, ...internalSync },
  product: { frontmatter: productFrontmatterSchema, ...internalSync },
  system_goal: { frontmatter: systemGoalFrontmatterSchema, ...internalSync },
  product_strategy: { frontmatter: productStrategyFrontmatterSchema, ...internalSync },
  data_sources: { frontmatter: dataSourcesFrontmatterSchema, ...internalSync },
  issue: { frontmatter: issueFrontmatterSchema, ...internalSync },
  platform: { frontmatter: platformFrontmatterSchema, ...internalSync },
  decision: {
    frontmatter: decisionFrontmatterSchema,
    ...internalSync,
    bodyProblems: (bodyMd: string) => decisionSections(bodyMd).missing,
    appliesToNode: true,
    agentSuggests: true,
  },
  knowledge: { frontmatter: knowledgeFrontmatterSchema, ...internalSync },
  entry: { frontmatter: collectionFrontmatterSchema, ...internalSync },
  profile: { frontmatter: z.strictObject({}), ...internalSync },
  policy: {
    frontmatter: policyFrontmatterSchema,
    ...internalSync,
    appliesToNode: true,
    agentSuggests: true,
  },
  portfolio: { frontmatter: collectionFrontmatterSchema, ...internalSync },
  program: { frontmatter: collectionFrontmatterSchema, ...internalSync },
  project: { frontmatter: collectionFrontmatterSchema, ...internalSync },
  okr: { frontmatter: collectionFrontmatterSchema, ...internalSync },
  charter: {
    frontmatter: charterFrontmatterSchema,
    ...internalSync,
    appliesToNode: true,
    agentSuggests: true,
    bodyProblems: (bodyMd: string) => charterSections(bodyMd).missing,
  },
  resource: { frontmatter: collectionFrontmatterSchema, ...internalSync },
  measure: { frontmatter: measureFrontmatterSchema, ...internalSync },
  dashboard: { frontmatter: dashboardFrontmatterSchema, ...internalSync },
  impact_story: {
    frontmatter: impactStoryFrontmatterSchema,
    classification: 'internal',
    offlineEligibility: 'never',
    agentSuggests: true,
  },
  evidence_ledger: { frontmatter: evidenceLedgerFrontmatterSchema, ...internalSync },
  meeting: { frontmatter: meetingFrontmatterSchema, ...internalSync },
  transcript: {
    frontmatter: transcriptFrontmatterSchema,
    classification: 'internal',
    offlineEligibility: 'never',
  },
  intake: { frontmatter: intakeFrontmatterSchema, ...internalSync },
  plan: { frontmatter: planFrontmatterSchema, ...internalSync },
} as const satisfies Record<PageType, PageTypeDefinition>;

const byType = new Map<string, PageTypeDefinition>(Object.entries(pageTypeRegistry));

export function pageTypeDefinition(type: string): PageTypeDefinition | undefined {
  return byType.get(type);
}
