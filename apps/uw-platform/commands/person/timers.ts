import type { CommandBody } from '@uw/contracts';
import { commandHandler, fromKernel } from '../handler.ts';

export const setTimerCommand = commandHandler({
  name: 'set_timer',
  action: 'admin',
  run: async ({ kernel, caller, harnessId }, body: CommandBody<'set_timer'>) => {
    const { persona, cadence, title, inputPageId } = body;
    const input = { harnessId, persona, cadence, title, inputPageId };
    return fromKernel(await kernel.timers.set(caller, input));
  },
});

export const clearTimerCommand = commandHandler({
  name: 'clear_timer',
  action: 'admin',
  run: async ({ kernel, caller, harnessId }, body: CommandBody<'clear_timer'>) =>
    fromKernel(await kernel.timers.clear(caller, { harnessId, persona: body.persona })),
});
