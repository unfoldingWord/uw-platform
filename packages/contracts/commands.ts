import { z } from 'zod';
import { timerCadenceSchema, timerTitleSchema } from './timers.ts';
import { jdAreaSchema } from './areas.ts';
import { DRAFT_STAGE_LIMIT, draftStageSchema } from './drafts.ts';
import { capabilityWordSchema, riskTierSchema } from './closed-sets.ts';
import {
  botAuthorsSchema,
  defaultBotAuthors,
  externalReviewerIdentitiesSchema,
  harnessTitleSchema,
  personaIdentitySchema,
  protectedPathsSchema,
  pullRequestRefSchema,
  repositorySchema,
  stageKeySchema,
  stageSchema,
  workflowBudgetMinorSchema,
} from './harness.ts';
import { slugSchema } from './pages.ts';
import { dataSourceKindSchema } from './page-types.ts';
import { fullShaSchema, requiredChecksSchema } from './ship-rule.ts';

export const commandNames = [
  'kickstart',
  'enqueue',
  'import',
  'reorder',
  'claim',
  'release',
  'submit_to_gate',
  'approve',
  'reject',
  'take_over',
  'override',
  'prompt_run',
  'stop_run',
  'pause',
  'resume',
  'tweak_package',
  'schedule_regular_tweak',
  'revoke_delegation',
  'recover_connectors',
  'activate_template',
  'open_workflow_draft',
  'save_workflow_draft',
  'take_over_workflow_draft',
  'discard_workflow_draft',
  'publish_workflow_draft',
  'set_hosted_builder',
  'activate_persona',
  'record_measurement',
  'set_shadow',
  'set_freeze',
  'set_stage_rules',
  'add_stage_instructions',
  'decide_gates',
  'refute_finding',
  'set_fix_claim',
  'set_title',
  'enqueue_epic',
  'change_template',
  'set_workflow_budget',
  'set_dispatch_allowed',
  'set_timer',
  'clear_timer',
] as const;

export const commandNameSchema = z.enum(commandNames);
export type CommandName = z.infer<typeof commandNameSchema>;

export const templateKeySchema = z.enum(['software', 'bml', 'check-only', 'timed']);
export type TemplateKey = z.infer<typeof templateKeySchema>;

const requestId = z.uuid();
const revision = z.number().int().min(1);
const itemId = z.uuid();
const nonBlank = (max: number) =>
  z
    .string()
    .max(max)
    .refine((value) => value.trim().length > 0, 'not blank');

const body = <Name extends CommandName, Shape extends z.ZodRawShape>(name: Name, shape: Shape) =>
  z.strictObject({ command: z.literal(name), requestId, ...shape });

const submitCommandSchema = body('submit_to_gate', {
  itemId,
  to: stageKeySchema.nullable(),
  pullRequest: pullRequestRefSchema.nullable(),
  head: fullShaSchema.nullable(),
}).refine(
  (command) => (command.pullRequest === null) === (command.head === null),
  'a pull request and its head come together',
);

export const overrideCommandSchema = body('override', {
  itemId,
  head: fullShaSchema.nullable(),
  reason: nonBlank(2000),
});

const itemIdList = z
  .array(itemId)
  .max(100)
  .refine((ids) => new Set(ids).size === ids.length, 'each item once');

const batchEntrySchema = z.strictObject({
  itemId,
  head: fullShaSchema,
  decision: z.enum(['approve', 'reject']),
});

const stageRulesSchema = stageSchema
  .pick({
    id: true,
    agentPickup: true,
    exitGate: true,
    wipLimit: true,
    instructionsPageId: true,
    validators: true,
  })
  .extend({
    wipLimit: z.number().int().min(1).max(1000),
    validators: draftStageSchema.shape.validators,
  });

const setStageRulesSchema = body('set_stage_rules', {
  stages: z
    .array(stageRulesSchema)
    .min(1)
    .max(DRAFT_STAGE_LIMIT)
    .refine(
      (stages) => new Set(stages.map((stage) => stage.id)).size === stages.length,
      'each stage once',
    ),
});

const setFreezeSchema = body('set_freeze', { frozen: z.boolean(), allow: itemIdList }).refine(
  (command) => command.frozen || command.allow.length === 0,
  'lifting a freeze names no item',
);

export const harnessCommandSchemas = {
  kickstart: body('kickstart', { pageId: z.uuid() }),
  enqueue: body('enqueue', {
    title: nonBlank(200),
    pageId: z.uuid().nullable(),
    due: z.iso.date().nullable(),
  }),
  import: body('import', { repository: repositorySchema, number: z.number().int().min(1) }),
  reorder: body('reorder', { itemId, beforeItemId: z.uuid().nullable() }),
  claim: body('claim', { itemId }),
  release: body('release', { itemId }),
  submit_to_gate: submitCommandSchema,
  approve: body('approve', { itemId, head: fullShaSchema.nullable() }),
  reject: body('reject', { itemId, findings: z.array(nonBlank(500)).max(50) }),
  take_over: body('take_over', { itemId }),
  override: overrideCommandSchema,
  prompt_run: body('prompt_run', { itemId, message: nonBlank(4000) }),
  stop_run: body('stop_run', { itemId }),
  pause: body('pause', { stageKey: stageKeySchema.nullable() }),
  resume: body('resume', { stageKey: stageKeySchema.nullable() }),
  tweak_package: body('tweak_package', { itemId }),
  schedule_regular_tweak: body('schedule_regular_tweak', {
    persona: personaIdentitySchema,
    capability: capabilityWordSchema,
    expiresAt: z.iso.datetime().nullable(),
    supersedes: z.uuid().nullable(),
    maxTier: riskTierSchema.nullable().default(null),
  }),
  revoke_delegation: body('revoke_delegation', { delegationId: z.uuid() }),
  recover_connectors: body('recover_connectors', {}),
  activate_template: body('activate_template', {
    harnessKey: slugSchema,
    title: harnessTitleSchema.optional(),
    jdArea: jdAreaSchema,
    template: templateKeySchema,
    repository: repositorySchema.nullable(),
    shadow: z.boolean().default(false),
    externalReviewerIdentities: externalReviewerIdentitiesSchema.default([]),
    requiredChecks: requiredChecksSchema.default([]),
    protectedPaths: protectedPathsSchema.default([]),
    botAuthors: botAuthorsSchema.default([...defaultBotAuthors]),
  }),
  open_workflow_draft: body('open_workflow_draft', {}),
  save_workflow_draft: body('save_workflow_draft', {
    revision,
    stages: z.array(draftStageSchema).max(DRAFT_STAGE_LIMIT),
  }),
  take_over_workflow_draft: body('take_over_workflow_draft', { reason: nonBlank(500) }),
  discard_workflow_draft: body('discard_workflow_draft', {}),
  publish_workflow_draft: body('publish_workflow_draft', { revision }),
  set_hosted_builder: body('set_hosted_builder', { enabled: z.boolean() }),
  set_dispatch_allowed: body('set_dispatch_allowed', { allowed: z.boolean() }),
  set_fix_claim: body('set_fix_claim', { enabled: z.boolean() }),
  set_workflow_budget: body('set_workflow_budget', {
    monthlyMinor: workflowBudgetMinorSchema.nullable(),
  }),
  set_timer: body('set_timer', {
    persona: personaIdentitySchema,
    cadence: timerCadenceSchema,
    title: timerTitleSchema,
    inputPageId: z.uuid().nullable(),
  }),
  clear_timer: body('clear_timer', { persona: personaIdentitySchema }),
  set_title: body('set_title', { title: harnessTitleSchema }),
  change_template: body('change_template', { template: templateKeySchema }),
  activate_persona: body('activate_persona', {
    pageId: z.uuid(),
    expectedVersion: z.number().int().min(1),
  }),
  record_measurement: body('record_measurement', {
    itemId,
    source: dataSourceKindSchema,
    name: nonBlank(100),
    value: z.number().finite(),
    asOf: z.iso.date(),
  }),
  set_shadow: body('set_shadow', { shadow: z.boolean() }),
  set_freeze: setFreezeSchema,
  set_stage_rules: setStageRulesSchema,
  add_stage_instructions: body('add_stage_instructions', {
    stageId: z.uuid(),
    title: nonBlank(200),
  }),
  decide_gates: body('decide_gates', {
    entries: z
      .array(batchEntrySchema)
      .min(1)
      .max(50)
      .refine(
        (entries) => new Set(entries.map((entry) => entry.itemId)).size === entries.length,
        'each item once',
      ),
  }),
  refute_finding: body('refute_finding', {
    itemId,
    runId: z.uuid(),
    finding: z.number().int().min(0).max(49),
  }),
  enqueue_epic: body('enqueue_epic', {
    repository: repositorySchema,
    number: z.number().int().min(1),
  }),
} as const satisfies Record<CommandName, z.ZodType>;

export const commandSchema = z.discriminatedUnion('command', [
  harnessCommandSchemas.kickstart,
  harnessCommandSchemas.enqueue,
  harnessCommandSchemas.import,
  harnessCommandSchemas.reorder,
  harnessCommandSchemas.claim,
  harnessCommandSchemas.release,
  harnessCommandSchemas.submit_to_gate,
  harnessCommandSchemas.approve,
  harnessCommandSchemas.reject,
  harnessCommandSchemas.take_over,
  harnessCommandSchemas.override,
  harnessCommandSchemas.prompt_run,
  harnessCommandSchemas.stop_run,
  harnessCommandSchemas.pause,
  harnessCommandSchemas.resume,
  harnessCommandSchemas.tweak_package,
  harnessCommandSchemas.schedule_regular_tweak,
  harnessCommandSchemas.revoke_delegation,
  harnessCommandSchemas.recover_connectors,
  harnessCommandSchemas.activate_template,
  harnessCommandSchemas.open_workflow_draft,
  harnessCommandSchemas.save_workflow_draft,
  harnessCommandSchemas.take_over_workflow_draft,
  harnessCommandSchemas.discard_workflow_draft,
  harnessCommandSchemas.publish_workflow_draft,
  harnessCommandSchemas.set_hosted_builder,
  harnessCommandSchemas.set_dispatch_allowed,
  harnessCommandSchemas.activate_persona,
  harnessCommandSchemas.record_measurement,
  harnessCommandSchemas.set_shadow,
  harnessCommandSchemas.set_freeze,
  harnessCommandSchemas.set_stage_rules,
  harnessCommandSchemas.add_stage_instructions,
  harnessCommandSchemas.decide_gates,
  harnessCommandSchemas.refute_finding,
  harnessCommandSchemas.set_fix_claim,
  harnessCommandSchemas.set_title,
  harnessCommandSchemas.enqueue_epic,
  harnessCommandSchemas.change_template,
  harnessCommandSchemas.set_workflow_budget,
  harnessCommandSchemas.set_timer,
  harnessCommandSchemas.clear_timer,
]);

export type Command = z.infer<typeof commandSchema>;
export type CommandBody<Name extends CommandName> = z.infer<(typeof harnessCommandSchemas)[Name]>;
export type StageRules = z.infer<typeof stageRulesSchema>;
export type OverrideCommand = z.infer<typeof overrideCommandSchema>;
