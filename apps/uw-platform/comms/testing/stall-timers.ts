import type { Timers } from '../../timers.ts';

export type StallTimers = {
  readonly timers: Timers;
  fire(): void;
};

export function stallTimers(): StallTimers {
  const waiting = new Set<() => void>();
  let fired = false;
  return {
    timers: {
      after: (_ms, signal) =>
        new Promise<void>((resolve) => {
          if (fired) {
            fired = false;
            resolve();
            return;
          }
          waiting.add(resolve);
          signal.addEventListener('abort', () => waiting.delete(resolve), { once: true });
        }),
    },
    fire: () => {
      if (waiting.size === 0) fired = true;
      for (const resolve of waiting) resolve();
      waiting.clear();
    },
  };
}
