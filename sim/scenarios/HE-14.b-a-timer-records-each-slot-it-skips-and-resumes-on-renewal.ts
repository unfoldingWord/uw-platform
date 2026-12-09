import assert from 'node:assert/strict';
import { readAllEvents } from '@uw/harness';
import { simCaller, simDelegate } from '../fixtures.ts';
import { value } from '../runs.ts';
import { defineScenario } from '../scenario.ts';
import { evidenceOf, fireTimers, setDaily, timedPersona, timedWorld } from '../timers.ts';

const day = 24 * 60 * 60_000;

export const scenario = defineScenario({
  id: 'HE-14',
  title:
    'a timer with no live delegation adds nothing and records no_live_delegation, fires again once a person grants a new one, fires only the newest slot after missed days and records each older one late, and records previous_open while its last item is still open',
  run: async (world) => {
    const scene = await timedWorld(world);
    value(await setDaily(scene, scene.admin, '09:30'));
    value(
      await world.kernel.delegations.revoke(simCaller(world, scene.owner), {
        delegationId: scene.delegationId,
      }),
    );
    world.adapters.clock.advance(day);
    assert.deepEqual(value(await fireTimers(scene)), { fired: 0, missed: 1 });
    value(
      await simDelegate(world, scene.owner, {
        harnessId: scene.harnessId,
        persona: timedPersona,
        capability: 'iterate',
        expiresAt: null,
        supersedes: null,
      }),
    );
    world.adapters.clock.advance(3 * day);
    assert.deepEqual(value(await fireTimers(scene)), { fired: 1, missed: 2 });
    world.adapters.clock.advance(day);
    assert.deepEqual(value(await fireTimers(scene)), { fired: 0, missed: 1 });
    const events = await world.adapters.store.transaction((tx) =>
      readAllEvents(tx, scene.harnessId, null),
    );
    const misses = evidenceOf(events, 'timer_missed') as readonly { why: string; slot: string }[];
    assert.deepEqual(
      misses.map((miss) => [miss.why, miss.slot.slice(0, 10)]),
      [
        ['no_live_delegation', '2026-10-01'],
        ['late', '2026-10-02'],
        ['late', '2026-10-03'],
        ['previous_open', '2026-10-05'],
      ],
    );
    const items = events.filter((event) => event.name === 'item_created');
    assert.equal(items.length, 1);
    return { state: { misses: misses.map((miss) => miss.why), items: items.length } };
  },
});
