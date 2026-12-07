import {
  ingestIdentity,
  type CapabilityWord,
  principalSchema,
  defaultCiChecks,
  systemIdentity,
  type Harness,
  type ItemState,
  type JdArea,
  type Principal,
  type RequiredCheck,
  type RiskTier,
  type Role,
  type Scope,
  type Stage,
  type PlanReport,
} from '@uw/contracts';
import { seedActivePersona, seedGrant, seedPerson, seedPlatformPage } from '@uw/db/test-seed';
import { DEFAULT_SPEND_CAP, type Caller, type Template } from '@uw/harness';
import type { World } from './world.ts';

const rowanPersonId = '00000000-0000-4000-8000-000000000001';

export type SimGrant = {
  readonly role: Role;
  readonly scopeKind: Scope;
  readonly scopeArea: JdArea | null;
  readonly expiresAt?: Date | null;
};

function twoDigits(n: number): string {
  return n.toString(10).padStart(2, '0');
}

export function simPersonId(n: number): string {
  return `00000000-0000-4000-8000-0000000001${twoDigits(n)}`;
}

function simGrantId(n: number, index: number): string {
  return `00000000-0000-4000-8000-00000002${twoDigits(n)}${twoDigits(index)}`;
}

async function personaOf(world: World, personId: string, email: string): Promise<Principal> {
  const grants = await world.adapters.grants.resolve(personId, world.adapters.clock.now());
  return principalSchema.parse({
    identity: `human:${personId}`,
    kind: 'person',
    personId,
    email,
    grants,
    interactive: true,
  });
}

export async function simPerson(
  world: World,
  n: number,
  grants: readonly SimGrant[],
): Promise<Principal> {
  const personId = simPersonId(n);
  const email = `person${n}@unfoldingword.org`;
  const { db } = world.database;
  await seedPerson(db, { id: personId, email });
  for (const [index, grant] of grants.entries()) {
    await seedGrant(db, {
      id: simGrantId(n, index),
      personId,
      role: grant.role,
      scopeKind: grant.scopeKind,
      scopeArea: grant.scopeArea,
      grantedAt: world.adapters.clock.now(),
      expiresAt: grant.expiresAt ?? null,
    });
  }
  return personaOf(world, personId, email);
}

export function simRowan(world: World): Promise<Principal> {
  return personaOf(world, rowanPersonId, 'rowan.test@unfoldingword.org');
}

export function simAgent(
  owner: Principal,
  persona: string,
  options: { readonly interactive: boolean },
): Principal {
  return principalSchema.parse({
    identity: `agent:${persona}`,
    kind: 'agent',
    personId: owner.personId,
    email: null,
    grants: owner.grants,
    interactive: options.interactive,
  });
}

export function simSystem(): Principal {
  return principalSchema.parse({
    identity: systemIdentity,
    kind: 'agent',
    personId: null,
    email: null,
    grants: [],
    interactive: false,
  });
}

export function simIngest(): Principal {
  return principalSchema.parse({
    identity: ingestIdentity,
    kind: 'agent',
    personId: null,
    email: null,
    grants: [],
    interactive: false,
  });
}

export function simCaller(world: World, actor: Principal, requestId: string | null = null): Caller {
  return { actor, traceId: world.adapters.ids.next(), requestId };
}

type SimHarnessOptions = {
  readonly key?: string;
  readonly title?: string;
  readonly jdArea?: JdArea;
  readonly repository?: string | null;
  readonly shadow?: boolean;
  readonly externalReviewerIdentities?: readonly string[];
  readonly botAuthors?: readonly string[];
  readonly requiredChecks?: readonly RequiredCheck[];
  readonly dispatchable?: boolean;
  readonly protectedPaths?: readonly string[];
  readonly exitChecks?: ExitChecks;
  readonly checkLoop?: boolean;
};

type ExitChecks = 'template' | 'no_pull_request' | 'none';

const checkedStages: ReadonlyMap<ExitChecks, ReadonlySet<string>> = new Map([
  ['template', new Set<string>()],
  ['no_pull_request', new Set(['build', 'check'])],
  ['none', new Set(['scope', 'plan', 'build', 'check'])],
]);

function withExitChecks(template: Template, options: SimHarnessOptions): Template {
  const cleared = checkedStages.get(options.exitChecks ?? 'no_pull_request') ?? new Set<string>();
  const checkLoop = options.checkLoop ?? false;
  return {
    ...template,
    stages: template.stages.map((stage) => {
      const validators = cleared.has(stage.key) ? [] : stage.validators;
      const feeds = stage.key === 'check' && !checkLoop ? [] : stage.feeds;
      return { ...stage, validators, feeds };
    }),
  };
}

export function platformPageIdOf(jdArea: JdArea): string {
  return `00000000-0000-4000-8000-${`a${jdArea.replace('-', '')}`.padStart(12, '0')}`;
}

async function seedDispatch(world: World, harness: Harness): Promise<void> {
  if (harness.repository === null) return;
  await seedPlatformPage(world.database.db, {
    id: platformPageIdOf(harness.jdArea),
    jdArea: harness.jdArea,
    repositories: [harness.repository],
  });
}

function defaultRepository(template: Template, key: string): string | null {
  if (template.key !== 'software') return null;
  return key === template.key ? 'unfoldingWord/uw-platform' : `unfoldingWord/${key}`;
}

function repositoryOf(template: Template, harnessKey: string, options: SimHarnessOptions) {
  return {
    repository:
      options.repository === undefined
        ? defaultRepository(template, harnessKey)
        : options.repository,
  };
}

function activationOf(world: World, template: Template, options: SimHarnessOptions) {
  const harnessKey = options.key ?? template.key;
  return {
    ...repositoryOf(template, harnessKey, options),
    harnessId: world.adapters.ids.next(),
    harnessKey,
    ...(options.title === undefined ? {} : { title: options.title }),
    jdArea: options.jdArea ?? '80-89',
    template: withExitChecks(template, options),
    shadow: options.shadow ?? false,
    externalReviewerIdentities: options.externalReviewerIdentities ?? [],
    ...(options.botAuthors === undefined ? {} : { botAuthors: options.botAuthors }),
    requiredChecks: options.requiredChecks ?? defaultCiChecks,
    protectedPaths: options.protectedPaths ?? [],
  };
}

export async function createSimHarness(
  world: World,
  template: Template,
  options: SimHarnessOptions = {},
): Promise<{
  readonly harness: Harness;
  readonly stages: readonly Stage[];
  readonly admin: Principal;
}> {
  const admin = await simRowan(world);
  const outcome = await world.kernel.stages.activate(
    simCaller(world, admin),
    activationOf(world, template, options),
  );
  if (outcome.status !== 'accepted') {
    throw new Error(`activating ${template.key} was refused: ${outcome.reason}`);
  }
  if (options.dispatchable !== false) await seedDispatch(world, outcome.value.harness);
  return { harness: outcome.value.harness, stages: outcome.value.stages, admin };
}

export type AdvanceInput = {
  readonly harnessId: string;
  readonly itemId: string;
  readonly worker: Principal;
  readonly through: readonly string[];
};

type StageAt = { readonly itemId: string; readonly stageKey: string; readonly where: string };

export const simPlan: PlanReport = {
  changes: 'Show the board.',
  files: ['apps/uw-platform/board.tsx'],
  proof: 'A test reads the board.',
  riskTier: 'standard',
  riskDomains: [],
};

function stageChecks(world: World, itemId: string, validator: string): Promise<boolean> {
  return world.adapters.store.transaction(async (tx) => {
    const item = await tx.harnessItems.read.byId(itemId);
    if (item === null) return false;
    const stages = await tx.harnessStages.read.forHarness(item.harnessId);
    const stage = stages.find((entry) => entry.key === item.stageKey);
    return stage?.validators.includes(validator) ?? false;
  });
}

async function simStageResult(world: World, caller: Caller, at: StageAt): Promise<void> {
  const step = at.stageKey === 'scope' ? 'scout' : at.stageKey === 'plan' ? 'plan' : null;
  if (step === null || !caller.actor.identity.startsWith('agent:')) return;
  const { itemId } = at;
  if (!(await stageChecks(world, itemId, step === 'scout' ? 'premise_holds' : 'plan_attached'))) {
    return;
  }
  const runId = world.adapters.ids.next();
  const recorded = await world.kernel.items.recordRunStep(caller, {
    itemId,
    runId,
    step,
    tokensIn: 0,
    tokensOut: 0,
    costBasis: 'subscription',
  });
  if (recorded.status !== 'accepted') {
    throw new Error(`recording ${step} at ${at.where} was refused: ${recorded.reason}`);
  }
  const result =
    step === 'scout'
      ? await world.kernel.items.recordPremise(caller, { itemId, runId, reason: 'it still holds' })
      : await world.kernel.items.attachPlan(caller, { itemId, runId, plan: simPlan });
  if (result.status !== 'accepted') {
    throw new Error(`the ${step} result at ${at.where} was refused: ${result.reason}`);
  }
}

export async function simAdvance(world: World, input: AdvanceInput): Promise<ItemState> {
  const caller = simCaller(world, input.worker);
  let item: ItemState | null = null;
  for (const stageKey of input.through) {
    const where = `${stageKey} in ${input.harnessId}`;
    const claimed = await world.kernel.items.claim(caller, {
      itemId: input.itemId,
      delegationId: null,
    });
    if (claimed.status !== 'accepted')
      throw new Error(`claiming ${where} was refused: ${claimed.reason}`);
    await simStageResult(world, caller, { itemId: input.itemId, stageKey, where });
    const submitted = await world.kernel.items.submit(caller, {
      itemId: input.itemId,
      to: null,
      evidence: {},
      change: null,
    });
    if (submitted.status !== 'accepted') {
      throw new Error(`submitting ${where} was refused: ${submitted.reason}`);
    }
    item = submitted.value.item;
  }
  if (item === null) throw new Error('advance needs at least one stage to pass through');
  return item;
}

export type ParkInput = {
  readonly harnessId: string;
  readonly admin: Principal;
  readonly title: string;
};

type HeldInput = ParkInput & {
  readonly agent: Principal;
  readonly delegationId: string | null;
};

async function enqueuedAtGatedCheck(world: World, input: ParkInput): Promise<string> {
  const caller = simCaller(world, input.admin);
  const gated = await world.kernel.stages.updateStage(caller, {
    harnessId: input.harnessId,
    stageKey: 'check',
    change: { exitGate: 'human_approval' },
  });
  if (gated.status !== 'accepted') throw new Error(`gating check was refused: ${gated.reason}`);
  const enqueued = await world.kernel.items.enqueue(caller, {
    harnessId: input.harnessId,
    title: input.title,
    pageId: null,
    priority: 1,
    due: null,
    delegationId: null,
  });
  if (enqueued.status !== 'accepted') throw new Error(`enqueue was refused: ${enqueued.reason}`);
  return enqueued.value.itemId;
}

export async function simParkedAtCheck(world: World, input: ParkInput): Promise<ItemState> {
  const itemId = await enqueuedAtGatedCheck(world, input);
  const parked = await simAdvance(world, {
    harnessId: input.harnessId,
    itemId,
    worker: input.admin,
    through: ['package', 'scope', 'plan', 'build', 'check'],
  });
  if (parked.gateStatus !== 'parked') throw new Error(`the item is ${parked.gateStatus} at check`);
  return parked;
}

export async function simHeldAtCheck(world: World, input: HeldInput): Promise<ItemState> {
  const itemId = await enqueuedAtGatedCheck(world, input);
  const atCheck = await simAdvance(world, {
    harnessId: input.harnessId,
    itemId,
    worker: input.admin,
    through: ['package', 'scope', 'plan', 'build'],
  });
  if (atCheck.stageKey !== 'check') throw new Error(`the item is at ${atCheck.stageKey}`);
  const claimed = await world.kernel.items.claim(simCaller(world, input.agent), {
    itemId,
    delegationId: input.delegationId,
  });
  if (claimed.status !== 'accepted')
    throw new Error(`claiming check was refused: ${claimed.reason}`);
  return claimed.value.item;
}

export async function simSeenHead(world: World, itemId: string): Promise<string | null> {
  const item = await world.adapters.store.transaction((tx) => tx.harnessItems.read.byId(itemId));
  return item?.expectedHead ?? null;
}

export async function readSpend(world: World): Promise<void> {
  const outcome = await world.kernel.breaker.check(simCaller(world, simSystem()), {
    ...DEFAULT_SPEND_CAP,
    since: world.adapters.clock.now(),
  });
  if (outcome.status !== 'accepted') {
    throw new Error(`the spend reading was refused: ${outcome.reason}`);
  }
}

type GrantInput = {
  readonly harnessId: string;
  readonly persona: string;
  readonly capability: CapabilityWord;
  readonly maxTier?: RiskTier | null;
  readonly expiresAt: Date | null;
  readonly supersedes: string | null;
};

export async function simDelegate(world: World, actor: Principal, input: GrantInput) {
  const granted = await world.kernel.delegations.grant(simCaller(world, actor), {
    ...input,
    maxTier: input.maxTier ?? null,
  });
  if (granted.status !== 'accepted') return granted;
  const projected = {
    identity: input.persona,
    harnessId: input.harnessId,
    frontmatter: { capability: input.capability },
  };
  await seedActivePersona(world.database.db, projected);
  return granted;
}
