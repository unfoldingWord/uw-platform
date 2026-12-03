import {
  personaFrontmatterSchema,
  personaSlugOf,
  type ApproveAt,
  type CapabilityWord,
  type Engine,
  type EventName,
  type Harness,
  type Identity,
  type PageStatus,
  type Principal,
  type RunOutcome,
  type RunShape,
  type VerbName,
} from '@uw/contracts';
import { formatDate } from '@uw/core/dates';
import { allowed, isAgent, readsDelegation } from '../access.ts';
import type { Caller } from '../caller.ts';
import { accepted, refused, type KernelOutcome } from '../outcome.ts';
import { budgetSpent, monthWindows, spentMinorOf } from '../runs/budget.ts';
import { activationChecks, type ActivationCheck } from '../personas/checks.ts';
import { toolsetOptions } from '../personas/toolset-options.ts';
import type { PersonaFrontmatter } from '../personas/types.ts';
import type { PageFacts, PersonaDay, RunRow, StoreTransaction } from '../ports.ts';
import { readableHarness, type ScenePorts } from '../reads/scene.ts';
import { refuteNames, refuteSince, refuteTallies } from './refutes.ts';
import { PLANE_LIMIT } from './types.ts';

export type PersonaRunSummary = {
  readonly runId: string;
  readonly itemId: string;
  readonly runShape: RunShape;
  readonly engine: Engine;
  readonly outcome: RunOutcome;
  readonly startedAt: string;
  readonly steps: RunRow['steps'];
};

export type PersonaDashboard = {
  readonly page: {
    readonly id: string;
    readonly title: string;
    readonly status: PageStatus;
    readonly version: number;
    readonly jdArea: string;
  };
  readonly activatedVersion: number | null;
  readonly runningToolset: readonly string[] | null;
  readonly persona: Identity;
  readonly toolset: readonly string[];
  readonly harness: Harness;
  readonly today: string;
  readonly runsToday: {
    readonly total: number;
    readonly byHost: { readonly platform: number; readonly external: number };
    readonly byEngine: Readonly<Partial<Record<Engine, number>>>;
  };
  readonly spend: {
    readonly costMinor: number;
    readonly computeMinor: number;
    readonly currency: 'USD';
    readonly subscriptionTokens: number;
    readonly budgetMinor: number;
    readonly monthMinor: number;
    readonly budgetSpent: boolean;
  };
  readonly escalation: { readonly ended: number; readonly escalated: number };
  readonly gateRefusals: number;
  readonly premisesHeld: number;
  readonly writes: number;
  readonly approveAt: ApproveAt | null;
  readonly refutes: {
    readonly findings: number;
    readonly refuted: number;
    readonly capped: boolean;
  } | null;
  readonly lastRuns: readonly PersonaRunSummary[];
  readonly delegations: {
    readonly count: number;
    readonly live:
      | readonly {
          readonly id: string;
          readonly personId: string;
          readonly capability: CapabilityWord;
          readonly expiresAt: string;
        }[]
      | null;
  };
  readonly canActivate: boolean;
  readonly canEdit: boolean;
  readonly toolsetOptions: readonly VerbName[] | null;
  readonly frontmatter: PersonaFrontmatter;
  readonly bodyMd: string;
  readonly checks: readonly ActivationCheck[];
};

type Scene = {
  readonly page: PageFacts;
  readonly frontmatter: PersonaFrontmatter;
  readonly harness: Harness;
  readonly principal: Principal;
  readonly activatedVersion: number | null;
  readonly running: PageFacts | null;
};

const LAST_RUNS = 5;
const SHOWN_DELEGATIONS = 50;
const DAY_MS = 86_400_000;
const counted: readonly EventName[] = [
  'gate_refused_to_agent',
  'checks_failed',
  'premise_held',
  'handed_to_person',
];

function startOfDay(at: Date): Date {
  return new Date(Math.floor(at.getTime() / DAY_MS) * DAY_MS);
}

async function freshPrincipal(ports: ScenePorts, tx: StoreTransaction, caller: Caller, at: Date) {
  const { personId } = caller.actor;
  if (personId === null) return caller.actor;
  return { ...caller.actor, grants: [...(await ports.grants.resolveIn(tx, personId, at))] };
}

async function sceneOf(
  ports: ScenePorts,
  tx: StoreTransaction,
  caller: Caller,
  pageId: string,
  at: Date,
): Promise<Scene | null> {
  const principal = await freshPrincipal(ports, tx, caller, at);
  const [page] = await tx.pages.read.facts([pageId]);
  if (page?.type !== 'persona' || !allowed(principal, 'read', page, at)) return null;
  const parsed = personaFrontmatterSchema.safeParse(page.frontmatter);
  if (!parsed.success) return null;
  const harness = await readableHarness(ports, tx, caller, parsed.data.harness, at);
  if (harness === null) return null;
  const activatedVersion = await tx.personas.read.activatedVersion(page.id);
  const running = await tx.personas.read.activatedPage(page.id);
  return { page, frontmatter: parsed.data, harness, principal, activatedVersion, running };
}

function runsToday(day: PersonaDay): PersonaDashboard['runsToday'] {
  const byEngine = new Map<Engine, number>();
  const byHost = { platform: 0, external: 0 };
  for (const { runShape, engine, count } of day.counts) {
    byEngine.set(engine, (byEngine.get(engine) ?? 0) + count);
    if (runShape === 'external-run') byHost.external += count;
    else byHost.platform += count;
  }
  const total = byHost.platform + byHost.external;
  return { total, byHost, byEngine: Object.fromEntries(byEngine) };
}

function summaryOf(run: RunRow): PersonaRunSummary {
  const { id: runId, itemId, runShape, engine, outcome, steps } = run;
  return {
    runId,
    itemId,
    runShape,
    engine,
    outcome,
    startedAt: run.startedAt.toISOString(),
    steps,
  };
}

async function delegationsOf(tx: StoreTransaction, scene: Scene, at: Date) {
  const filter = {
    personId: null,
    persona: scene.frontmatter.identity,
    harnessId: scene.harness.id,
  };
  const count = await tx.delegations.read.countLive(filter, at);
  if (!allowed(scene.principal, 'admin', scene.harness, at)) return { count, live: null };
  const live = await tx.delegations.read.firstLive(filter, at, SHOWN_DELEGATIONS);
  const readable = live.filter((delegation) =>
    readsDelegation(scene.principal, delegation, scene.harness, at),
  );
  const shown = readable.map((delegation) => ({
    id: delegation.id,
    personId: delegation.personId,
    capability: delegation.capability,
    expiresAt: delegation.expiresAt.toISOString(),
  }));
  return { count, live: shown };
}

function newerThanActivated({ page, activatedVersion }: Scene): boolean {
  return activatedVersion !== null && page.version > activatedVersion;
}

function awaitingActivation(scene: Scene): boolean {
  const { status } = scene.page;
  return status === 'suggested' || (status === 'active' && newerThanActivated(scene));
}

function runningToolset(scene: Scene): readonly string[] | null {
  if (scene.running === null || !newerThanActivated(scene)) return null;
  const parsed = personaFrontmatterSchema.safeParse(scene.running.frontmatter);
  return parsed.success ? parsed.data.toolset : null;
}

function abilities(scene: Scene, at: Date) {
  const { principal, page, harness } = scene;
  const person = !isAgent(principal);
  const writes = person && allowed(principal, 'write', page, at);
  const admin = person && allowed(principal, 'admin', harness, at);
  return {
    canActivate: awaitingActivation(scene) && writes && admin,
    canEdit: writes && admin,
    toolsetOptions: writes ? toolsetOptions(principal, page.jdArea, at) : null,
  };
}

function checksOf(scene: Scene, canEdit: boolean, at: Date) {
  return activationChecks({
    frontmatter: scene.frontmatter,
    body: scene.page.bodyMd,
    activator: canEdit ? scene.principal : null,
    area: scene.harness.jdArea,
    at,
  });
}

async function figures(tx: StoreTransaction, scene: Scene, since: Date, at: Date) {
  const identity = scene.frontmatter.identity;
  const harnessId = scene.harness.id;
  const day = await tx.harnessRuns.read.personaDay({ identity, harnessId, since });
  const personaSlug = personaSlugOf(identity) ?? '';
  const events = await tx.harnessEvents.read.countForPersona({
    harnessId,
    personaSlug,
    names: counted,
    since,
  });
  const last = await tx.harnessRuns.read.forPersona({
    identity,
    harnessId,
    since: null,
    limit: LAST_RUNS,
  });
  const month = await tx.harnessRuns.read.spendFor({
    harnessId,
    persona: identity,
    since: monthWindows(at).month,
    until: null,
  });
  return { day, events, last, monthMinor: spentMinorOf(month) };
}

function budgetOf(frontmatter: PersonaFrontmatter, monthMinor: number) {
  const budgetMinor = frontmatter.budget.monthly_minor;
  const hosted = frontmatter.run_shape === 'workflow-run';
  return { budgetMinor, monthMinor, budgetSpent: hosted && budgetSpent(monthMinor, budgetMinor) };
}

async function refutesOf(
  tx: StoreTransaction,
  scene: Scene,
  at: Date,
): Promise<PersonaDashboard['refutes']> {
  if (scene.frontmatter.capability !== 'review') return null;
  const events = await tx.harnessEvents.read.recent({
    since: refuteSince(at),
    names: refuteNames,
    agentsOnly: false,
    limit: PLANE_LIMIT,
    harnessIds: [scene.harness.id],
  });
  const mine = refuteTallies(events).find((tally) => tally.persona === scene.frontmatter.identity);
  return {
    findings: mine?.findings ?? 0,
    refuted: mine?.refuted ?? 0,
    capped: events.length === PLANE_LIMIT,
  };
}

function pageSummary(page: PageFacts): PersonaDashboard['page'] {
  const { id, title, status, version, jdArea } = page;
  return { id, title, status, version, jdArea };
}

export async function personaView(
  ports: ScenePorts,
  tx: StoreTransaction,
  caller: Caller,
  pageId: string,
  at: Date,
): Promise<KernelOutcome<PersonaDashboard>> {
  if (isAgent(caller.actor)) return refused('not_permitted', { actor: caller.actor.identity });
  const scene = await sceneOf(ports, tx, caller, pageId, at);
  if (scene === null) return refused('page_not_found', { pageId });
  const since = startOfDay(at);
  const { day, events, last, monthMinor } = await figures(tx, scene, since, at);
  const counts = (name: EventName) => events.get(name) ?? 0;
  const { page, frontmatter } = scene;
  const able = abilities(scene, at);
  return accepted({
    page: pageSummary(page),
    activatedVersion: scene.activatedVersion,
    runningToolset: runningToolset(scene),
    persona: frontmatter.identity,
    toolset: frontmatter.toolset,
    harness: scene.harness,
    today: formatDate(since),
    runsToday: runsToday(day),
    spend: {
      costMinor: day.meteredMinor,
      computeMinor: day.computeMinor,
      currency: 'USD',
      subscriptionTokens: day.subscriptionTokens,
      ...budgetOf(frontmatter, monthMinor),
    },
    escalation: { ended: day.ended, escalated: day.escalated + counts('handed_to_person') },
    gateRefusals: counts('gate_refused_to_agent') + counts('checks_failed'),
    premisesHeld: counts('premise_held'),
    writes: day.writes,
    approveAt: frontmatter.capability === 'review' ? frontmatter.approve_at : null,
    refutes: await refutesOf(tx, scene, at),
    lastRuns: last.map(summaryOf),
    delegations: await delegationsOf(tx, scene, at),
    ...able,
    frontmatter,
    bodyMd: page.bodyMd,
    checks: await checksOf(scene, able.canEdit, at),
  });
}
