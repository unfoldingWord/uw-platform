import { type Identity, type Principal } from '@uw/contracts';
import { timed, type Caller } from '@uw/harness';
import {
  createSimHarness,
  readSpend,
  simCaller,
  simDelegate,
  simPerson,
  simSystem,
} from './fixtures.ts';
import { builderFrontmatter, personaPrincipal, seedPersona, value, type RunWorld } from './runs.ts';
import type { World } from './world.ts';

export const timedPersona = 'agent:timed-task' as Identity;
const timedPageId = '00000000-0000-4000-8000-000000009601';

export type TimedWorld = Omit<RunWorld, 'itemId'>;

export async function timedWorld(world: World): Promise<TimedWorld> {
  const { harness, admin } = await createSimHarness(world, timed, { key: 'timed' });
  await readSpend(world);
  const owner = await simPerson(world, 4, [
    { role: 'admin', scopeKind: 'jd_area', scopeArea: '80-89' },
  ]);
  const granted = await simDelegate(world, owner, {
    harnessId: harness.id,
    persona: timedPersona,
    capability: 'iterate',
    expiresAt: null,
    supersedes: null,
  });
  const scene = { world, harnessId: harness.id, admin, owner };
  await seedPersona(scene, {
    id: timedPageId,
    frontmatter: builderFrontmatter(scene, {
      identity: timedPersona,
      capability: 'iterate',
      toolset: ['read_page', 'write_page', 'record_run_step', 'submit_to_gate'],
    }),
  });
  return {
    ...scene,
    delegationId: value(granted).id,
    pageId: timedPageId,
    persona: personaPrincipal(owner, timedPersona),
  };
}

export const secondPersona = 'agent:second-task' as Identity;
const secondPageId = '00000000-0000-4000-8000-000000009602';

export async function addSecondPersona(scene: TimedWorld) {
  const granted = await simDelegate(scene.world, scene.owner, {
    harnessId: scene.harnessId,
    persona: secondPersona,
    capability: 'iterate',
    expiresAt: null,
    supersedes: null,
  });
  await seedPersona(scene, {
    id: secondPageId,
    frontmatter: builderFrontmatter(scene, {
      identity: secondPersona,
      capability: 'iterate',
      toolset: ['read_page', 'write_page', 'record_run_step', 'submit_to_gate'],
    }),
  });
  return { delegationId: value(granted).id, persona: personaPrincipal(scene.owner, secondPersona) };
}

export function setDaily(
  scene: TimedWorld,
  actor: Principal,
  at: string,
  persona: Identity = timedPersona,
) {
  return scene.world.kernel.timers.set(simCaller(scene.world, actor), {
    harnessId: scene.harnessId,
    persona,
    cadence: { every: 'day', at },
    title: 'Daily task {date}',
    inputPageId: null,
  });
}

export function fireTimers(scene: Pick<TimedWorld, 'world'>) {
  return scene.world.kernel.timers.fireDue(simCaller(scene.world, simSystem()), { limit: 20 });
}

export function systemOf(world: World): Caller {
  return simCaller(world, simSystem());
}

export function evidenceOf(
  events: readonly { readonly name: string; readonly evidence: unknown }[],
  name: string,
): readonly unknown[] {
  return events.filter((event) => event.name === name).map((event) => event.evidence);
}
