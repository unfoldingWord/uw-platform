import assert from 'node:assert/strict';
import { readAllEvents } from '@uw/harness';
import { readSpend, simCaller } from '../fixtures.ts';
import { beatOf, value } from '../runs.ts';
import { defineScenario } from '../scenario.ts';
import {
  addSecondPersona,
  evidenceOf,
  fireTimers,
  secondPersona,
  setDaily,
  systemOf,
  timedWorld,
  type TimedWorld,
} from '../timers.ts';
import type { World } from '../world.ts';

const minute = 60_000;
const day = 24 * 60 * minute;

async function firedItem(world: World, scene: TimedWorld): Promise<string> {
  const events = await world.adapters.store.transaction((tx) =>
    readAllEvents(tx, scene.harnessId, null),
  );
  const [fired] = evidenceOf(events, 'timer_fired') as readonly { itemId: string }[];
  assert.ok(fired);
  return fired.itemId;
}

async function otherPersonaIsKeptOut(world: World, scene: TimedWorld, itemId: string) {
  const other = await beatOf({ ...scene, itemId });
  const polled = value(
    await world.kernel.reads.poll(other, {
      harnessId: scene.harnessId,
      limit: 10,
    }),
  );
  assert.deepEqual(polled, []);
  const claimed = await world.kernel.items.claim(other, {
    itemId,
    delegationId: scene.delegationId,
  });
  assert.deepEqual(claimed.status === 'error' ? [claimed.reason, claimed.detail['why']] : null, [
    'not_permitted',
    'timed_for_another_persona',
  ]);
  return polled.length;
}

export const scenario = defineScenario({
  id: 'HE-14',
  title:
    'an item a timer adds is only for the persona whose timer added it: another live persona on the same workflow neither polls nor claims it, the beat starts the timer’s persona on it, and replacing the timer while that item is open still records previous_open at the next slot',
  run: async (world) => {
    const scene = await timedWorld(world);
    const second = await addSecondPersona(scene);
    value(await setDaily(scene, scene.admin, '09:30', secondPersona));
    world.adapters.clock.advance(31 * minute);
    assert.deepEqual(value(await fireTimers(scene)), { fired: 1, missed: 0 });
    const itemId = await firedItem(world, scene);
    await readSpend(world);
    const shownToOther = await otherPersonaIsKeptOut(world, scene, itemId);
    const polledBySecond = value(
      await world.kernel.reads.poll(simCaller(world, second.persona), {
        harnessId: scene.harnessId,
        limit: 10,
      }),
    );
    assert.deepEqual(
      polledBySecond.map((item) => item.itemId),
      [itemId],
    );
    const beaten = value(await world.kernel.runs.beat(systemOf(world), { limit: 10 }));
    assert.deepEqual(
      beaten.started.map((run) => [run.itemId, run.persona]),
      [[itemId, secondPersona]],
    );
    value(await setDaily(scene, scene.admin, '10:00', secondPersona));
    world.adapters.clock.advance(day);
    assert.deepEqual(value(await fireTimers(scene)), { fired: 0, missed: 1 });
    const events = await world.adapters.store.transaction((tx) =>
      readAllEvents(tx, scene.harnessId, null),
    );
    const misses = evidenceOf(events, 'timer_missed') as readonly { why: string }[];
    assert.deepEqual(
      misses.map((miss) => miss.why),
      ['previous_open'],
    );
    return {
      state: {
        shownToOther,
        startedFor: beaten.started.map((run) => run.persona),
        afterReplace: misses.map((miss) => miss.why),
      },
    };
  },
});
