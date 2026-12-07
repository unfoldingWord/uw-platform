import { setTimeout as pause } from 'node:timers/promises';
import { createClient, type Database } from '@uw/db/client';
import { createMigratedDatabase, testServer } from '@uw/db/test-database';
import { lockWaiters } from '@uw/db/store';
import { HOSTED_RUN_CEILING_MINOR, type Grants, type Kernel } from '@uw/harness';
import { describe, expect, it } from 'vitest';
import { platformGrants } from '../ports/grants.ts';
import { platformRuns } from '../ports/runs.ts';
import { fakeWorkflowBinding } from '../runs/testing.ts';
import { accepted, callerOf, enqueued } from '../testing/commands.ts';
import { kernelOn } from '../testing/kernel.ts';
import { hostRig, personaPrincipal, type HostRig } from '../testing/run-host.ts';
import { systemPrincipal } from '@uw/core/principal';

type Connections = { readonly one: Database; readonly two: Database; readonly observer: Database };
type Gate = { readonly grants: Grants; readonly hasArrived: () => boolean };
type Scene = { readonly connections: Connections; readonly rig: HostRig; readonly other: string };

const host = callerOf(systemPrincipal());

function gatedAt(db: Database, call: number, release: Promise<void>): Gate {
  let calls = 0;
  let arrived = false;
  const inner = platformGrants(db);
  return {
    hasArrived: () => arrived,
    grants: {
      resolve: (personId, at) => inner.resolve(personId, at),
      resolveIn: async (tx, personId, at) => {
        calls += 1;
        if (calls === call) {
          arrived = true;
          await release;
        }
        return inner.resolveIn(tx, personId, at);
      },
      lockAndReread: (tx, personId, at) => inner.lockAndReread(tx, personId, at),
      holders: (area, at) => inner.holders(area, at),
    },
  };
}

function kernelWith(db: Database, rig: HostRig, grants: Grants): Kernel {
  return kernelOn(db, rig.clock, { grants, runs: platformRuns(fakeWorkflowBinding()) });
}

async function inScope(rig: HostRig): Promise<string> {
  const itemId = await enqueued(rig.db, rig.harnessId, 'A second hosted run');
  const admin = callerOf(rig.admin);
  accepted(await rig.kernel.items.claim(admin, { itemId, delegationId: null }));
  const submitted = accepted(
    await rig.kernel.items.submit(admin, { itemId, to: null, evidence: {}, change: null }),
  );
  expect(submitted.result).toBe('advanced');
  return itemId;
}

async function sceneOn(connections: Connections): Promise<Scene> {
  const rig = await hostRig(connections.observer, host);
  await connections.observer.$client`
    UPDATE pages SET frontmatter = jsonb_set(frontmatter, '{budget,monthly_minor}',
      to_jsonb(${HOSTED_RUN_CEILING_MINOR}::int))
    WHERE type = 'persona'`;
  await connections.observer.$client`
    UPDATE page_versions SET frontmatter = jsonb_set(frontmatter, '{budget,monthly_minor}',
      to_jsonb(${HOSTED_RUN_CEILING_MINOR}::int))
    WHERE type = 'persona'`;
  return { connections, rig, other: await inScope(rig) };
}

async function withScene(work: (scene: Scene) => Promise<void>): Promise<void> {
  const database = await createMigratedDatabase(testServer ?? '');
  const connections: Connections = {
    one: createClient(database.connectionString),
    two: createClient(database.connectionString),
    observer: createClient(database.connectionString),
  };
  try {
    await work(await sceneOn(connections));
  } finally {
    await Promise.all(Object.values(connections).map((db) => db.$client.end()));
    await database.drop();
  }
}

function startOn(kernel: Kernel, scene: Scene, itemId: string) {
  return kernel.runs.start(callerOf(personaPrincipal(scene.rig)), {
    itemId,
    delegationId: scene.rig.delegationId,
    personaPageId: '00000000-0000-4000-8000-000000009901',
  });
}

async function secondBlocked(scene: Scene, settled: () => boolean): Promise<boolean> {
  for (let waited = 0; waited < 3_000; waited += 20) {
    if (settled()) return false;
    if ((await lockWaiters(scene.connections.observer)) > 0) return true;
    await pause(20);
  }
  return false;
}

async function oneOfTwoAdmitted(scene: Scene): Promise<void> {
  let release = (): void => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const first = gatedAt(scene.connections.one, 2, released);
  const one = startOn(
    kernelWith(scene.connections.one, scene.rig, first.grants),
    scene,
    scene.rig.itemId,
  );
  while (!first.hasArrived()) await pause(10);
  const plain = platformGrants(scene.connections.two);
  const two = startOn(kernelWith(scene.connections.two, scene.rig, plain), scene, scene.other);
  let settled = false;
  void two.finally(() => {
    settled = true;
  });
  try {
    const blocked = await secondBlocked(scene, () => settled);
    release();
    const outcomes = await Promise.all([one, two]);
    expect(outcomes.map((outcome) => outcome.status)).toEqual(['accepted', 'error']);
    expect(outcomes[1]).toMatchObject({ reason: 'persona_budget_spent' });
    expect(blocked).toBe(true);
  } finally {
    release();
    await Promise.allSettled([one, two]);
  }
}

describe.skipIf(!testServer)(
  'HE-11 two hosted starts for one persona at once, on real connections, with room for one run',
  () => {
    it('serialises admission on the persona and the workflow and admits only one', () =>
      withScene(oneOfTwoAdmitted));
  },
);
