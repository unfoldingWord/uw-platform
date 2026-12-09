import type { Caller } from '../caller.ts';
import type { KernelOutcome } from '../outcome.ts';
import type { Ports, TimerRow } from '../ports.ts';
import { timersOn } from './read.ts';
import { fireDueTimers, type FiredTimers, type FireTimersInput } from './fire.ts';
import { clearTimer, setTimer, type ClearTimerInput, type SetTimerInput } from './set.ts';

type TimerPorts = Pick<Ports, 'clock' | 'grants' | 'ids' | 'store'>;

export type TimerCommands = {
  set(caller: Caller, input: SetTimerInput): Promise<KernelOutcome<TimerRow>>;
  clear(
    caller: Caller,
    input: ClearTimerInput,
  ): Promise<KernelOutcome<{ readonly cleared: boolean }>>;
  fireDue(caller: Caller, input: FireTimersInput): Promise<KernelOutcome<FiredTimers>>;
  forHarness(caller: Caller, harnessId: string): Promise<KernelOutcome<readonly TimerRow[]>>;
};

export function createTimerCommands(ports: TimerPorts): TimerCommands {
  return {
    set: (caller, input) => setTimer(ports, caller, input),
    clear: (caller, input) => clearTimer(ports, caller, input),
    fireDue: (caller, input) => fireDueTimers(ports, caller, input),
    forHarness: (caller, harnessId) => timersOn(ports, caller, harnessId),
  };
}
