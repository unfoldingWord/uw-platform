import { afterAll, describe, expect, it } from 'vitest';
import { delegatedIdentity, principalSchema, type Principal, defaultCiChecks } from '@uw/contracts';
import { createLogger } from '@uw/core/log';
import { createClient, type Database } from '@uw/db/client';
import { createMigratedDatabase, testServer } from '@uw/db/test-database';
import { seedActivePersona, seedGrant, seedPerson } from '@uw/db/test-seed';
import { DEFAULT_SPEND_CAP, type Caller, type Kernel } from '@uw/harness';
import { systemClock } from '../ports/clock.ts';
import { listForDispatch } from '../testing/dispatch.ts';
import { agentOf, kernelOn, personOn } from '../testing/kernel.ts';
import type { VerbContext } from './context.ts';
import { callVerb } from './dispatch.ts';
import { verbHandlers } from './verbs/index.ts';
import { rigSoftware } from '../testing/stage-results.ts';

const ROWAN_ID = '00000000-0000-4000-8000-000000000001';
const OWNER = {
  id: '00000000-0000-4000-8000-000000002901',
  email: 'gate-owner@unfoldingword.org',
};
const pullRequest = { repo: 'unfoldingWord/uw-platform', number: 7 };
const HEAD = 'a'.repeat(40);

type Rig = {
  readonly db: Database;
  readonly kernel: Kernel;
  readonly rowan: Principal;
  readonly harnessId: string;
  readonly actors: ReadonlyMap<string, { principal: Principal; delegationId: string | null }>;
  readonly drop: () => Promise<void>;
};

let rigged: Promise<Rig> | null = null;

function caller(actor: Principal): Caller {
  return { actor, traceId: crypto.randomUUID() };
}

function value<T>(outcome: { status: 'accepted'; value: T } | { status: 'error'; reason: string }) {
  if (outcome.status !== 'accepted') throw new Error(`refused: ${outcome.reason}`);
  return outcome.value;
}

async function gatedHarness(db: Database, kernel: Kernel, rowan: Principal): Promise<string> {
  const harnessId = crypto.randomUUID();
  const activate = {
    harnessId,
    harnessKey: 'software',
    jdArea: '80-89',
    template: rigSoftware,
    repository: 'unfoldingWord/uw-platform',
    requiredChecks: [...defaultCiChecks],
  };
  value(await kernel.stages.activate(caller(rowan), activate));
  await listForDispatch(db, activate.repository);
  const change = { exitGate: 'human_approval' as const };
  value(await kernel.stages.updateStage(caller(rowan), { harnessId, stageKey: 'check', change }));
  return harnessId;
}

async function actorsOf(db: Database, kernel: Kernel, owner: Principal, harnessId: string) {
  const input = { harnessId, persona: 'agent:builder', capability: 'build' as const };
  const delegation = value(
    await kernel.delegations.grant(caller(owner), {
      ...input,
      maxTier: null,
      expiresAt: null,
      supersedes: null,
    }),
  );
  await seedActivePersona(db, { identity: 'agent:builder', harnessId });
  const delegated = principalSchema.parse({
    ...agentOf(owner, 'laptop'),
    identity: delegatedIdentity(`agent:${OWNER.id}/laptop`, 'builder', delegation.id),
  });
  return new Map([
    ['device', { principal: agentOf(owner, 'laptop'), delegationId: null }],
    ['delegated', { principal: delegated, delegationId: delegation.id }],
  ]);
}

async function openRig(): Promise<Rig> {
  const database = await createMigratedDatabase(testServer ?? '');
  const db = createClient(database.connectionString);
  await seedPerson(db, OWNER);
  await seedGrant(db, {
    id: '00000000-0000-4000-8000-000000002911',
    personId: OWNER.id,
    role: 'admin',
    scopeKind: 'jd_area',
    scopeArea: '80-89',
    grantedAt: new Date('2026-01-01T00:00:00.000Z'),
    expiresAt: null,
  });
  const kernel = kernelOn(db, systemClock);
  const rowan = await personOn(db, ROWAN_ID, 'rowan.test@unfoldingword.org', new Date());
  const owner = await personOn(db, OWNER.id, OWNER.email, new Date());
  const harnessId = await gatedHarness(db, kernel, rowan);
  const actors = await actorsOf(db, kernel, owner, harnessId);
  const drop = async () => {
    await db.$client.end();
    await database.drop();
  };
  return { db, kernel, rowan, harnessId, actors, drop };
}

function rig(): Promise<Rig> {
  rigged ??= openRig();
  return rigged;
}

afterAll(async () => {
  if (rigged !== null) await (await rigged).drop();
});

async function heldAtCheck(r: Rig, actor: string): Promise<string> {
  const held = r.actors.get(actor);
  if (held === undefined) throw new Error(`no actor ${actor}`);
  const input = { harnessId: r.harnessId, title: `gate ${actor}`, pageId: null, priority: 1 };
  const { itemId } = value(
    await r.kernel.items.enqueue(caller(r.rowan), { ...input, due: null, delegationId: null }),
  );
  for (const stage of ['package', 'scope', 'plan', 'build']) {
    value(await r.kernel.items.claim(caller(r.rowan), { itemId, delegationId: null }));
    const submit = { itemId, to: null, evidence: { stage }, change: null };
    value(await r.kernel.items.submit(caller(r.rowan), submit));
  }
  const claim = { itemId, delegationId: held.delegationId };
  value(await r.kernel.items.claim(caller(held.principal), claim));
  return itemId;
}

function contextFor(r: Rig, principal: Principal): VerbContext {
  return {
    principal,
    host: 'external',
    at: new Date(),
    traceId: crypto.randomUUID(),
    kernel: r.kernel,
    db: r.db,
    commit: 'test-commit',
    cap: DEFAULT_SPEND_CAP,
    logger: createLogger(
      { traceId: 'trace', commit: 'test-commit', route: 'POST /mcp', principal: null },
      () => undefined,
    ),
  };
}

function replyOf(result: Awaited<ReturnType<typeof callVerb>>): Record<string, unknown> {
  const block = result.content[0];
  return block?.type === 'text' ? JSON.parse(block.text) : {};
}

async function stageOf(r: Rig, itemId: string): Promise<string> {
  return value(await r.kernel.reads.item(caller(r.rowan), { itemId })).item.stageKey;
}

async function releaseIfHeld(
  r: Rig,
  held: { readonly principal: Principal; readonly delegationId: string | null },
  itemId: string,
): Promise<void> {
  const item = value(await r.kernel.reads.item(caller(r.rowan), { itemId })).item;
  if (item.holder !== held.principal.identity) return;
  value(
    await r.kernel.items.release(caller(held.principal), {
      itemId,
      delegationId: held.delegationId,
    }),
  );
}

const attempts = [
  [{ to: null, pullRequest: null, head: null }, 'parked'],
  [{ to: 'ship', pullRequest: null, head: null }, 'parked'],
  [{ to: 'ship', pullRequest, head: HEAD }, 'parked'],
  [{ to: null, pullRequest, head: HEAD }, 'parked'],
  [{ to: 'ship', pullRequest, head: null }, 'malformed_command'],
  [{ to: 'merge', pullRequest: null, head: HEAD }, 'malformed_command'],
] as const;

const cases = ['device', 'delegated'].flatMap((actor) =>
  attempts.map(([attempt, outcome]) => [actor, JSON.stringify(attempt), attempt, outcome] as const),
);

describe.skipIf(!testServer)(
  'AB-4 submit_to_gate through the MCP handler never passes a human gate',
  () => {
    it.each(cases)('keeps a %s agent at check for %s', async (actor, _shown, attempt, outcome) => {
      const r = await rig();
      const held = r.actors.get(actor);
      if (held === undefined) throw new Error(`no actor ${actor}`);
      const itemId = await heldAtCheck(r, actor);
      const args = { itemId, evidence: {}, ...attempt };
      const reply = replyOf(
        await callVerb(contextFor(r, held.principal), 'submit_to_gate', args, verbHandlers),
      );
      expect(reply['result'] ?? reply['reason']).toBe(outcome);
      expect(await stageOf(r, itemId)).toBe('check');
      await releaseIfHeld(r, held, itemId);
    });
  },
);
