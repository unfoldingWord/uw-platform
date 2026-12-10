export type Serial = <T>(work: () => Promise<T>) => Promise<T>;

export const unserialized: Serial = (work) => work();

export function createSerial(): Serial {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(work: () => Promise<T>): Promise<T> => {
    const next = tail.then(work, work);
    tail = next.catch(() => undefined);
    return next;
  };
}
