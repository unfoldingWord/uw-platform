import type { z } from 'zod';
import type { Timers } from '../../timers.ts';

const CALL_TIMEOUT_MS = 10_000;

export type Outcome<T, R extends string> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: R };

export type OutboundDeps = {
  readonly fetcher: typeof fetch;
  readonly timers: Timers;
};

export function refusal<R extends string>(reason: R): { readonly ok: false; readonly reason: R } {
  return { ok: false, reason };
}

export function success<T>(value: T): { readonly ok: true; readonly value: T } {
  return { ok: true, value };
}

export async function boundedCall<T, R extends string>(
  work: (signal: AbortSignal) => Promise<Outcome<T, R>>,
  timers: Timers,
  onFailure: R,
  ms: number = CALL_TIMEOUT_MS,
): Promise<Outcome<T, R>> {
  const clock = new AbortController();
  const request = new AbortController();
  try {
    const expiry = timers.after(ms, clock.signal).then(() => {
      request.abort();
      return refusal(onFailure);
    });
    return await Promise.race([work(request.signal), expiry]);
  } catch {
    return refusal(onFailure);
  } finally {
    clock.abort();
  }
}

export async function jsonOf<S extends z.ZodType>(
  response: Response,
  schema: S,
): Promise<z.infer<S> | null> {
  const body: unknown = await response.json().catch(() => null);
  const parsed = schema.safeParse(body);
  return parsed.success ? parsed.data : null;
}
