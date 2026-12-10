import assert from 'node:assert/strict';
import type { Identity, Principal } from '@uw/contracts';
import { simCaller, simPerson } from '../fixtures.ts';
import { reasonOf, value } from '../runs.ts';
import { defineScenario } from '../scenario.ts';
import { fireTimers, setDaily, timedWorld } from '../timers.ts';

export const scenario = defineScenario({
  id: 'HE-15',
  title:
    'only an admin of the workflow area sets or clears a timer, only for a persona whose active page is hosted and whose capability reaches the first stage, setting it again replaces the live one, and a cleared timer never fires',
  run: async (world) => {
    const scene = await timedWorld(world);
    const editor = await simPerson(world, 7, [
      { role: 'editor', scopeKind: 'jd_area', scopeArea: '80-89' },
    ]);
    assert.equal(reasonOf(await setDaily(scene, editor, '09:30')), 'not_permitted');
    assert.equal(reasonOf(await setDaily(scene, scene.persona, '09:30')), 'not_permitted');
    const stranger = 'agent:not-here' as Identity;
    assert.equal(reasonOf(await setDaily(scene, scene.admin, '09:30', stranger)), 'not_permitted');
    const first = value(await setDaily(scene, scene.admin, '09:30'));
    const second = value(await setDaily(scene, scene.admin, '10:15'));
    assert.notEqual(first.id, second.id);
    const listed = value(
      await world.kernel.timers.forHarness(simCaller(world, editor), scene.harnessId),
    );
    assert.deepEqual(
      listed.map((timer) => [timer.id, timer.atMinute]),
      [[second.id, 615]],
    );
    const clear = (actor: Principal) =>
      world.kernel.timers.clear(simCaller(world, actor), {
        harnessId: scene.harnessId,
        persona: second.persona as Identity,
      });
    assert.equal(reasonOf(await clear(editor)), 'not_permitted');
    assert.deepEqual(value(await clear(scene.admin)), { cleared: true });
    assert.deepEqual(value(await clear(scene.admin)), { cleared: false });
    world.adapters.clock.advance(2 * 24 * 60 * 60_000);
    assert.deepEqual(value(await fireTimers(scene)), { fired: 0, missed: 0 });
    return { state: { live: listed.length } };
  },
});
