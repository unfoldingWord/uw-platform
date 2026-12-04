import {
  verbIo,
  type Engine,
  type PlanReport,
  type ReadFinding,
  type ReviewVerdict,
  type submitToGateResultSchema,
  type VerbName,
} from '@uw/contracts';
import { errorFields } from '@uw/core/log';
import {
  engineDescriptor,
  parseReviewVerdict,
  parseScoutVerdict,
  planReport,
  PortNotWiredError,
  premiseReport,
  ProviderMismatchError,
  reportReminder,
  reviewReport,
  SCOUT_ENGINE,
  stageStepOf,
  type LoopStep,
  type StageWork,
  type ReportedBy,
  type TurnMessage,
} from '@uw/harness';
import { engineAdapter } from '../engines/registry.ts';
import type { EngineWork, EngineWorkResult } from '../engines/seam.ts';
import { stepToolOf } from '../engines/tool-schemas.ts';
import { builderAccess, pulledChange } from './builder-github.ts';
import type { RunDeps } from './deps.ts';
import {
  contextText,
  fixPrompt,
  planPrompt,
  reviewPrompt,
  scoutPrompt,
  workPrompt,
} from './prompts.ts';
import { promptSourceOf, reviewSourceOf, titleSourceOf, type ReadText } from './prompt-source.ts';
import {
  callCore,
  countedHttp,
  countedTools,
  haltedBy,
  isOpen,
  minorOf,
  openStep,
  recordStep,
  sceneCaller,
  StepHalted,
  type Halted,
  type OpenStep,
} from './steps.ts';

export type ReadDone = ReadText & {
  readonly kind: 'read';
  readonly step: StageWork;
  readonly review: boolean;
  readonly approved: boolean;
  readonly fix: boolean;
};

type ReviewRead = {
  readonly verdict: ReviewVerdict;
  readonly findings: readonly ReadFinding[];
};

type ModelRan = {
  readonly kind: 'model';
  readonly text: string | null;
  readonly outcome: EngineWorkResult['outcome'];
  readonly resolvedProvider: string | null;
  readonly resolvedModel: string;
};

export type ModelDone = ModelRan & { readonly review?: ReviewRead | null };

type Ran = ModelRan & { readonly reported: { readonly input: unknown } | null };

export type Mismatch = { readonly kind: 'mismatch'; readonly detail: string };

export type ScoutDone = {
  readonly kind: 'scout';
  readonly holds: boolean;
  readonly reason: string;
};

export type PlanDone = { readonly kind: 'plan'; readonly report: PlanReport };

export type Unreadable = { readonly kind: 'unreadable' };

export type Submitted = {
  readonly kind: 'submitted';
  readonly result: (typeof submitToGateResultSchema.options)[number];
};

type ModelPlan = {
  readonly step: 'scout' | 'plan' | 'work';
  readonly engine: Engine;
  readonly model: string;
  readonly provider: string;
  readonly prompt: string;
  readonly stepTool?: LoopStep;
  readonly again?: (first: EngineWorkResult) => Retry | null;
};

type Retry = {
  readonly prompt: string;
  readonly history: readonly TurnMessage[] | null;
  readonly turnLimit: number;
};

const readOnly: ReadonlySet<VerbName> = new Set<VerbName>([
  'search_pages',
  'read_page',
  'resolve_context',
  'query_entities',
  'get_health',
]);
const RENEW_MS = 5 * 60 * 1000;
const RETRY_TURNS = 2;
const nudge = (tool: string) => `You did not report your verdict. Call the \`${tool}\` tool now.`;
const premiseStep = stepToolOf(premiseReport);
const reviewStep = stepToolOf(reviewReport);
const planStep = stepToolOf(planReport);

async function within<T>(
  deps: RunDeps,
  runId: string,
  only: ReadonlySet<VerbName> | null,
  work: (open: OpenStep) => Promise<T | Halted>,
): Promise<T | Halted> {
  const opened = await openStep(deps, runId, only);
  if (!isOpen(opened)) return opened;
  try {
    return await work(opened);
  } catch (error) {
    if (error instanceof StepHalted) return haltedBy(error.reason, error.detail);
    throw error;
  } finally {
    await opened.close();
  }
}

type ItemContext = {
  readonly context: string;
  readonly plan: string | null;
  readonly premise: string | null;
};

function planText(plan: unknown): string | null {
  const read = verbIo.resolve_context.output.shape.plan.safeParse(plan);
  if (!read.success || read.data === null) return null;
  return `${read.data.title}\n\n${read.data.bodyMd}`;
}

function premiseText(premise: unknown): string | null {
  const read = verbIo.resolve_context.output.shape.premise.safeParse(premise);
  return read.success && read.data !== null ? read.data.reason : null;
}

export function contextParts(reply: Readonly<Record<string, unknown>>): ItemContext {
  const { plan, premise, ...rest } = reply;
  return {
    context: contextText(JSON.stringify(rest)),
    plan: planText(plan),
    premise: premiseText(premise),
  };
}

async function itemContext(open: OpenStep): Promise<ItemContext> {
  const reply = await callCore(open.core, 'resolve_context', { itemId: open.scene.item.itemId });
  const fields = typeof reply === 'object' && reply !== null ? reply : {};
  return contextParts(Object.fromEntries(Object.entries(fields)));
}

export async function readContext(open: OpenStep): Promise<string> {
  return (await itemContext(open)).context;
}

export function readBody(deps: RunDeps, runId: string): Promise<ReadDone | Halted> {
  return within(deps, runId, null, async (open) => {
    const { item, capability } = open.scene;
    const { context, plan, premise } = await itemContext(open);
    const prompts = await recordStep(open, { step: 'read', tokensIn: 0, tokensOut: 0 });
    const step = stageStepOf(capability, item.stageKey);
    return {
      kind: 'read',
      title: item.title,
      titleSource: titleSourceOf(item),
      context,
      plan,
      premise,
      prompts: [...prompts],
      comments: [],
      step,
      review: step === 'review',
      approved: step === 'review' && open.scene.approvedAtHead,
      fix: step === 'fix',
    };
  });
}

function onTurnOf(deps: RunDeps, open: OpenStep): () => Promise<void> {
  let renewed = deps.clock.now().getTime();
  const { run, item } = open.scene;
  return async () => {
    const found = await deps.runKernel.runs.scene(deps.host, run.id);
    if (found.status !== 'accepted') throw new StepHalted(found.reason, found.detail);
    const now = deps.clock.now().getTime();
    if (now - renewed < RENEW_MS) return;
    const lease = await deps.verbKernel.items.renewLease(sceneCaller(open.scene), {
      itemId: item.itemId,
    });
    if (lease.status !== 'accepted') throw new StepHalted(lease.reason, lease.detail);
    renewed = now;
  };
}

async function engineWork(
  deps: RunDeps,
  engine: Engine,
  work: EngineWork,
): Promise<EngineWorkResult> {
  try {
    return await engineAdapter(deps.engines, engine).work(work);
  } catch (error) {
    if (error instanceof PortNotWiredError) {
      deps.logger.warn('engine not wired', { outcome: 'not_wired', engine, ...errorFields(error) });
    }
    throw error;
  }
}

function merged(first: readonly VerbName[], second: readonly VerbName[]): VerbName[] {
  return [...new Set([...first, ...second])];
}

function unrunFix(plan: ModelPlan): Ran {
  return {
    kind: 'model',
    text: null,
    outcome: 'checks_not_run_locally',
    resolvedProvider: null,
    resolvedModel: plan.model,
    reported: null,
  };
}

function plus(a: number | null, b: number | null): number | null {
  return a === null || b === null ? null : a + b;
}

function bothTries(first: EngineWorkResult, second: EngineWorkResult): EngineWorkResult {
  return {
    ...second,
    inputTokens: first.inputTokens + second.inputTokens,
    outputTokens: first.outputTokens + second.outputTokens,
    costMicros: plus(first.costMicros, second.costMicros),
    computeMinor: plus(first.computeMinor, second.computeMinor),
    toolsCalled: merged(first.toolsCalled, second.toolsCalled),
  };
}

function again(
  plan: ModelPlan,
  retry: Retry,
): Pick<EngineWork, 'prompt' | 'history' | 'turnLimit'> {
  const { prompt, history, turnLimit } = retry;
  if (history !== null) return { prompt, history, turnLimit };
  return { prompt: `${plan.prompt}\n\n${prompt}`, turnLimit };
}

async function modelRun(deps: RunDeps, open: OpenStep, plan: ModelPlan): Promise<Ran> {
  const { run, item, persona } = open.scene;
  const tools = countedTools(open.client);
  const toolset = persona.toolset.filter(
    (verb) => verb !== 'record_run_step' && (plan.step === 'work' || readOnly.has(verb)),
  );
  const http = countedHttp(open.http, new Set(toolset));
  const refused = (host: string, path: string) =>
    deps.logger.warn('sandbox egress refused', { outcome: 'egress_refused', host, path });
  const access = await builderAccess(deps, open.scene, plan.step);
  if (plan.step === 'work' && open.scene.capability === 'fix' && access.checkout === null) {
    return unrunFix(plan);
  }
  const work: EngineWork = {
    runId: run.id,
    itemId: item.itemId,
    traceId: run.traceId,
    persona: persona.identity,
    model: plan.model,
    pinnedProvider: plan.provider,
    instructions: persona.instructions,
    prompt: plan.prompt,
    toolset,
    checkout: access.checkout,
    tools,
    onTurn: onTurnOf(deps, open),
    egress: { mcp: http.handle, github: access.github, refused },
    ...(plan.stepTool === undefined ? {} : { step: plan.stepTool }),
  };
  const first = await engineWork(deps, plan.engine, work);
  const retry = plan.again?.(first) ?? null;
  const result =
    retry === null
      ? first
      : bothTries(first, await engineWork(deps, plan.engine, { ...work, ...again(plan, retry) }));
  await recordStep(open, {
    step: plan.step,
    tokensIn: result.inputTokens,
    tokensOut: result.outputTokens,
    costMinor: minorOf(result.costMicros),
    computeMinor: result.computeMinor,
    model: result.resolvedModel,
    resolvedProvider: plan.step === 'work' ? result.resolvedProvider : null,
    toolsCalled: merged(result.toolsCalled, http.called()),
    writes: tools.writes() + http.writes(),
  });
  const { text, outcome, resolvedProvider, resolvedModel } = result;
  const reported = result.reported ?? null;
  return { kind: 'model', text, outcome, resolvedProvider, resolvedModel, reported };
}

async function guardedModelRun(
  deps: RunDeps,
  open: OpenStep,
  plan: ModelPlan,
): Promise<Ran | Mismatch> {
  try {
    return await modelRun(deps, open, plan);
  } catch (error) {
    if (!(error instanceof ProviderMismatchError)) throw error;
    return { kind: 'mismatch', detail: `${plan.provider}/${error.resolved ?? 'none'}` };
  }
}

function scoutRead(text: string | null, reported: Ran['reported']): ScoutDone | null {
  const tool = premiseReport.input.safeParse(reported?.input);
  const verdict = tool.success ? tool.data : null;
  const block = verdict === null ? parseScoutVerdict(text) : null;
  const read = verdict ?? (block?.ok === true ? block.verdict : null);
  if (read === null) return null;
  return { kind: 'scout', holds: read.premise === 'holds', reason: read.reason };
}

function retryOf(first: EngineWorkResult, prompt: string): Retry {
  return { prompt, history: first.history ?? null, turnLimit: RETRY_TURNS };
}

function scoutAgain(first: EngineWorkResult): Retry | null {
  if (scoutRead(first.text, first.reported ?? null) !== null) return null;
  return retryOf(first, nudge(premiseReport.name));
}

function reviewRead(text: string | null, reported: Ran['reported']): ReviewRead | null {
  const tool = reviewReport.input.safeParse(reported?.input);
  if (tool.success) return tool.data;
  const block = parseReviewVerdict(text);
  return block.ok ? block.verdict : null;
}

function reviewAgain(by: ReportedBy): (first: EngineWorkResult) => Retry | null {
  return (first) => {
    if (first.outcome !== 'ended') return null;
    if (reviewRead(first.text, first.reported ?? null) !== null) return null;
    return retryOf(first, reportReminder(by));
  };
}

function reportedBy(engine: Engine): ReportedBy {
  return engineDescriptor(engine).kind === 'sandbox' ? 'answer' : 'tool';
}

function apiStep(deps: RunDeps, open: OpenStep): Pick<ModelPlan, 'engine' | 'model' | 'provider'> {
  const { persona } = open.scene;
  const own = persona.engine === SCOUT_ENGINE;
  return {
    engine: SCOUT_ENGINE,
    model: own ? persona.model : deps.scout.model,
    provider: own ? persona.provider : deps.scout.provider,
  };
}

function scoutPlan(deps: RunDeps, open: OpenStep, prompt: string): ModelPlan {
  return {
    ...apiStep(deps, open),
    step: 'scout',
    prompt,
    stepTool: premiseStep,
    again: scoutAgain,
  };
}

export function scoutBody(
  deps: RunDeps,
  runId: string,
  read: ReadText,
): Promise<ScoutDone | Unreadable | Mismatch | Halted> {
  return within(deps, runId, readOnly, async (open) => {
    const done = await guardedModelRun(
      deps,
      open,
      scoutPlan(deps, open, scoutPrompt(promptSourceOf(read, open.scene.item.itemId))),
    );
    if (done.kind === 'mismatch') return done;
    return scoutRead(done.text, done.reported) ?? { kind: 'unreadable' };
  });
}

function planRead(reported: Ran['reported']): PlanReport | null {
  const tool = planReport.input.safeParse(reported?.input);
  return tool.success ? tool.data : null;
}

function planAgain(first: EngineWorkResult): Retry | null {
  if (planRead(first.reported ?? null) !== null) return null;
  return retryOf(first, nudge(planReport.name));
}

function planPlan(deps: RunDeps, open: OpenStep, prompt: string): ModelPlan {
  return { ...apiStep(deps, open), step: 'plan', prompt, stepTool: planStep, again: planAgain };
}

export function planBody(
  deps: RunDeps,
  runId: string,
  read: ReadText,
): Promise<PlanDone | Unreadable | Mismatch | Halted> {
  return within(deps, runId, readOnly, async (open) => {
    const source = promptSourceOf(read, open.scene.item.itemId);
    const done = await guardedModelRun(deps, open, planPlan(deps, open, planPrompt(source)));
    if (done.kind === 'mismatch') return done;
    const report = planRead(done.reported);
    return report === null ? { kind: 'unreadable' } : { kind: 'plan', report };
  });
}

function promptOf(
  read: ReadDone & { readonly diff: string | null },
  itemId: string,
  by: ReportedBy,
): string {
  if (read.diff !== null) return reviewPrompt(reviewSourceOf(read, itemId, read.diff), by);
  const source = promptSourceOf(read, itemId);
  return read.fix ? fixPrompt(source) : workPrompt(source);
}

function workPlan(open: OpenStep, prompt: string, reviewing: boolean): ModelPlan {
  const { persona } = open.scene;
  const plan = {
    step: 'work' as const,
    engine: persona.engine,
    model: persona.model,
    provider: persona.provider,
    prompt,
  };
  const again = reviewAgain(reportedBy(persona.engine));
  return reviewing ? { ...plan, stepTool: reviewStep, again } : plan;
}

export function workBody(
  deps: RunDeps,
  runId: string,
  read: ReadDone & { readonly diff: string | null },
): Promise<ModelDone | Mismatch | Halted> {
  return within(deps, runId, null, async (open) => {
    const reviewing = read.diff !== null;
    const by = reportedBy(open.scene.persona.engine);
    const prompt = promptOf(read, open.scene.item.itemId, by);
    const done = await guardedModelRun(deps, open, workPlan(open, prompt, reviewing));
    if (done.kind === 'mismatch') return done;
    const { kind, text, outcome, resolvedProvider, resolvedModel, reported } = done;
    const review = reviewing ? reviewRead(text, reported) : null;
    return { kind, text, outcome, resolvedProvider, resolvedModel, review };
  });
}

async function parkAtGate(deps: RunDeps, runId: string): Promise<Submitted | Halted> {
  const parked = await deps.runKernel.runs.hibernateAtGate(deps.host, runId);
  if (parked.status === 'accepted') return { kind: 'submitted', result: 'parked' };
  const halted = haltedBy(parked.reason, parked.detail);
  return halted.kind === 'hibernated' ? { kind: 'submitted', result: 'parked' } : halted;
}

async function submitHeld(deps: RunDeps, runId: string): Promise<Submitted | Halted> {
  const sent = await within(deps, runId, null, async (open) => {
    const recorded = open.scene.run.steps.some((step) => step.step === 'submit');
    if (!recorded) await recordStep(open, { step: 'submit', tokensIn: 0, tokensOut: 0 });
    const change = await pulledChange(deps, open.scene);
    const reply = await callCore(open.core, 'submit_to_gate', {
      itemId: open.scene.item.itemId,
      evidence: {},
      to: null,
      pullRequest: change?.pullRequest ?? null,
      head: change?.head ?? null,
    });
    const { result } = verbIo.submit_to_gate.output.parse(reply);
    return { kind: 'submitted' as const, result };
  });
  if (sent.kind !== 'submitted' || sent.result !== 'parked') return sent;
  return parkAtGate(deps, runId);
}

export async function submitBody(deps: RunDeps, runId: string): Promise<Submitted | Halted> {
  const progress = await deps.runKernel.runs.progress(deps.host, runId);
  if (progress.status !== 'accepted') return haltedBy(progress.reason, progress.detail);
  const { run, item } = progress.value;
  if (item.holder === run.persona) return submitHeld(deps, runId);
  if (item.gateStatus === 'parked') return parkAtGate(deps, runId);
  return { kind: 'submitted', result: 'advanced' };
}
