import type { Logger } from '@uw/core/log';
import type { Caller, Kernel } from '@uw/harness';

const TIMER_LIMIT = 20;

type TimerStep = {
  readonly kernel: Kernel;
  readonly caller: Caller;
  readonly logger: Logger;
};

export async function fireTimers({ kernel, caller, logger }: TimerStep): Promise<void> {
  const fired = await kernel.timers.fireDue(caller, { limit: TIMER_LIMIT });
  if (fired.status !== 'accepted') {
    logger.warn('timers refused', { step: 'timers', outcome: fired.reason });
    return;
  }
  logger.info('timers fired', {
    step: 'timers',
    outcome: 'timers_fired',
    fired: fired.value.fired,
    missed: fired.value.missed,
  });
}
