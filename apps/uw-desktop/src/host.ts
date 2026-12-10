export type Host = Window & typeof globalThis;

export type Work = {
  readonly track: <T>(work: Promise<T>) => Promise<T>;
  readonly settled: () => Promise<void>;
};

export function createWork(): Work {
  const pending = new Set<Promise<unknown>>();
  return {
    track: (work) => {
      pending.add(work);
      const forget = (): void => {
        pending.delete(work);
      };
      work.then(forget, forget);
      return work;
    },
    settled: async () => {
      while (pending.size > 0) await Promise.allSettled([...pending]);
    },
  };
}
