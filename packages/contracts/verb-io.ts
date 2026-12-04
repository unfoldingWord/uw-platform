import { z } from 'zod';
import { jdAreaSchema } from './areas.ts';
import { assistantVerbIo } from './assistant-verb-io.ts';
import { renderChartInputSchema, renderedChartSchema } from './chart-spec.ts';
import {
  costBasisSchema,
  evidenceLabelSchema,
  learningKindSchema,
  learningTierSchema,
  ledgerLabelSchema,
} from './closed-sets.ts';
import { healthReportSchema } from './health.ts';
import { entityMeasureSchema, measureVerbIo } from './measure-verb-io.ts';
import { fileContentTypes, fileSchema, MAX_AGENT_FILE_BASE64_LENGTH } from './page-reads.ts';
import { pdfExportReplySchema, pdfTargetSchema } from './pdf-exports.ts';
import { pullRequestRefSchema, stageKeySchema } from './harness.ts';
import { planReportSchema } from './plans.ts';
import { oneLineReasonSchema } from './reasons.ts';
import { runStepCosts, runStepSchema } from './runs.ts';
import { fullShaSchema } from './ship-rule.ts';
import { renderChannelSchema } from './stories.ts';
import { storyVerbIo } from './story-verb-io.ts';
import { commsVerbIo } from './comms-verb-io.ts';
import { policyEnforcementSchema, policyLevelSchema } from './policies.ts';
import {
  frontmatterSchema,
  pageSchema,
  pageStatusSchema,
  pageTypeSchema,
  slugSchema,
} from './pages.ts';
import type { VerbName } from './verb-names.ts';
import { collectionKeySchema, propertyKeySchema } from './collections.ts';
import { collectionReplySchema, rowsReplySchema } from './collection-reads.ts';

export const submitToGateResultSchema = z.enum([
  'advanced',
  'parked',
  'checks_failed',
  'awaiting_review',
]);

const json = z.record(z.string(), z.json());
const limit = z.number().int().min(1).max(50);
const channel = renderChannelSchema.default('platform');
const pageSummary = pageSchema.pick({
  id: true,
  type: true,
  jdArea: true,
  slug: true,
  title: true,
  status: true,
});
const lease = z.object({
  leaseExpiresAt: z.iso.datetime().nullable(),
  leaseWarning: z.boolean(),
});

const contextLearningSchema = z.object({
  page: pageSummary,
  confidence: evidenceLabelSchema,
  asOf: z.iso.date(),
  reviewBy: z.iso.date().nullable(),
  supersedes: z.array(z.uuid()),
  contradicts: z.boolean(),
  kind: learningKindSchema,
  modifies: z.array(z.uuid()),
  tier: learningTierSchema,
});

const contextLedgerSchema = z.object({
  page: pageSummary,
  entries: z
    .array(
      z.object({
        id: z.string().min(1).max(60),
        statement: z.string().min(1).max(2000),
        label: ledgerLabelSchema,
        source: z.string().min(1).max(60),
        confirmedBy: z.string().min(1).nullable(),
        asOf: z.iso.date(),
      }),
    )
    .max(200),
});

export const recordRunStepReplySchema = lease.extend({
  prompts: z.array(z.string().min(1).max(4000)).max(20),
});

export const verbIo = {
  search_pages: {
    input: z.object({
      query: z.string().min(1).max(200),
      type: pageTypeSchema.nullable(),
      limit,
      channel,
    }),
    output: z.object({ pages: z.array(pageSummary) }),
  },
  read_page: {
    input: z.object({ pageId: z.uuid(), channel }),
    output: z.object({ page: pageSchema }),
  },
  write_page: {
    input: z.object({
      pageId: z.uuid(),
      type: pageTypeSchema,
      jdArea: jdAreaSchema,
      slug: slugSchema,
      title: z.string().min(1).max(200),
      parentId: z.uuid().nullable(),
      frontmatter: frontmatterSchema,
      bodyMd: z.string().max(1_000_000),
      expectedVersion: z.number().int().min(1).nullable(),
    }),
    output: z.object({
      pageId: z.uuid(),
      version: z.number().int().min(1),
      status: pageStatusSchema,
      reviewSetId: z.uuid().nullable(),
    }),
  },
  attach_file: {
    input: z.object({
      fileId: z.uuid(),
      pageId: z.uuid(),
      name: z.string().trim().min(1).max(200),
      contentType: z.enum(fileContentTypes),
      contentBase64: z.base64().min(1).max(MAX_AGENT_FILE_BASE64_LENGTH),
    }),
    output: z.object({ file: fileSchema }),
  },
  render_pdf: {
    input: z.strictObject({ target: pdfTargetSchema, channel }),
    output: pdfExportReplySchema,
  },
  resolve_context: {
    input: z.object({ itemId: z.uuid(), channel }),
    output: z.object({
      decisions: z.array(
        z.object({
          page: pageSummary,
          level: policyLevelSchema,
          decidedOn: z.iso.date(),
          learnings: z.array(z.uuid()).max(20),
        }),
      ),
      plan: pageSummary.extend({ bodyMd: pageSchema.shape.bodyMd }).nullable(),
      premise: z.object({ reason: z.string().min(1).max(200), at: z.iso.datetime() }).nullable(),
      policies: z.array(
        z.object({
          page: pageSummary,
          level: policyLevelSchema,
          enforcement: policyEnforcementSchema,
          effectiveFrom: z.iso.date(),
          effectiveUntil: z.iso.date().nullable(),
        }),
      ),
      learnings: z.array(contextLearningSchema),
      instructions: pageSummary.extend({ bodyMd: pageSchema.shape.bodyMd }).nullable(),
      package: z.array(pageSummary),
      measures: z.array(entityMeasureSchema).max(20),
      ledger: contextLedgerSchema.nullable(),
      formats: z.object({ declaration: z.string().min(1), ledger: z.string().min(1) }),
    }),
  },
  query_entities: {
    input: z.object({ query: z.string().regex(/^[a-z][a-z_]*$/), params: json }),
    output: z.object({ rows: z.array(json) }),
  },
  create_task: {
    input: z.object({
      title: z.string().min(1).max(200),
      jdArea: jdAreaSchema,
      pageId: z.uuid().nullable(),
      due: z.iso.date().nullable(),
    }),
    output: z.object({ taskId: z.uuid(), status: z.literal('suggested') }),
  },
  list_gifts: {
    input: z.object({ since: z.iso.date() }),
    output: z.object({ gifts: z.array(json) }),
  },
  create_draft_journal_entry: {
    input: z.object({
      memo: z.string().min(1).max(500),
      lines: z
        .array(
          z.object({
            account: z.string().min(1).max(64),
            amountMinor: z.number().int(),
            currency: z.string().regex(/^[A-Z]{3}$/),
          }),
        )
        .min(2),
    }),
    output: z.object({ entryId: z.uuid() }),
  },
  poll_queue: {
    input: z.object({ harnessId: z.uuid().nullable(), limit }),
    output: z.object({
      items: z.array(
        z.object({
          itemId: z.uuid(),
          harnessId: z.uuid(),
          stage: z.string().min(1),
          title: z.string().min(1),
          priority: z.number().int(),
        }),
      ),
    }),
  },
  claim_item: {
    input: z.object({
      itemId: z.uuid(),
      delegationId: z.uuid().nullable(),
      adoptBranch: z.boolean().default(false),
    }),
    output: lease.extend({
      itemId: z.uuid(),
      branch: z.strictObject({
        name: z.string().regex(/^harness\/[0-9a-f-]{36}$/),
        startFrom: fullShaSchema.nullable(),
        adopted: z.boolean(),
      }),
    }),
  },
  submit_to_gate: {
    input: z
      .strictObject({
        itemId: z.uuid(),
        evidence: json,
        to: stageKeySchema.nullable(),
        pullRequest: pullRequestRefSchema.nullable(),
        head: z
          .string()
          .regex(/^(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/)
          .nullable(),
        attach: z
          .array(z.uuid())
          .max(10)
          .refine((pages) => new Set(pages).size === pages.length, 'each page is attached once')
          .default([]),
      })
      .refine(
        (input) => (input.pullRequest === null) === (input.head === null),
        'a pull request and its head come together',
      ),
    output: z.object({
      itemId: z.uuid(),
      result: submitToGateResultSchema,
      failures: z.array(z.string()),
    }),
  },
  record_run_step: {
    input: z.strictObject({
      itemId: z.uuid(),
      runId: z.uuid(),
      step: runStepSchema,
      tokensIn: z.number().int().min(0),
      tokensOut: z.number().int().min(0),
      costBasis: costBasisSchema,
      ...runStepCosts,
    }),
    output: recordRunStepReplySchema,
  },
  record_premise: {
    input: z.strictObject({
      itemId: z.uuid(),
      runId: z.uuid(),
      reason: oneLineReasonSchema,
    }),
    output: z.object({ itemId: z.uuid() }),
  },
  attach_plan: {
    input: z.strictObject({ itemId: z.uuid(), runId: z.uuid(), plan: planReportSchema }),
    output: z.object({ itemId: z.uuid() }),
  },
  read_collection: {
    input: z.strictObject({ collection: collectionKeySchema }),
    output: collectionReplySchema,
  },
  read_view: {
    input: z.strictObject({
      viewId: z.uuid(),
      limit: z.number().int().min(1).max(200).default(50),
      cursor: z
        .string()
        .regex(/^[0-9]{1,7}$/)
        .nullable()
        .default(null),
    }),
    output: rowsReplySchema,
  },
  create_row: {
    input: z.strictObject({
      collection: collectionKeySchema,
      rowId: z.uuid(),
      jdArea: jdAreaSchema,
      title: z.string().min(1).max(200),
      values: z.record(propertyKeySchema, z.json()).default({}),
      template: z.uuid().nullable().default(null),
    }),
    output: z.object({ rowId: z.uuid(), version: z.number().int().min(1) }),
  },
  set_property: {
    input: z.strictObject({
      collection: collectionKeySchema,
      rowId: z.uuid(),
      property: propertyKeySchema,
      value: z.json(),
    }),
    output: z.object({ rowId: z.uuid(), version: z.number().int().min(1) }),
  },
  get_health: {
    input: z.object({ harnessId: z.uuid() }),
    output: healthReportSchema,
  },
  ...assistantVerbIo,
  ...measureVerbIo,
  render_chart: { input: renderChartInputSchema, output: renderedChartSchema },
  ...storyVerbIo,
  ...commsVerbIo,
} as const satisfies Record<VerbName, { input: z.ZodType; output: z.ZodType }>;
