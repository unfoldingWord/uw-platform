import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { stallTimers } from '../testing/stall-timers.ts';
import { boundedCall, jsonOf } from './bounded.ts';

describe('a bounded outbound call', () => {
  it('answers the work outcome when the work finishes first', async () => {
    const { timers } = stallTimers();
    const outcome = await boundedCall(async () => ({ ok: true, value: 7 }), timers, 'unreachable');
    expect(outcome).toEqual({ ok: true, value: 7 });
  });

  it('answers the timeout reason, never throwing, when the work throws or stalls', async () => {
    const stall = stallTimers();
    const thrown = await boundedCall(
      async () => Promise.reject(new Error('offline')),
      stall.timers,
      'unreachable',
    );
    expect(thrown).toEqual({ ok: false, reason: 'unreachable' });
    const stalled = boundedCall(
      () => {
        stall.fire();
        return new Promise<never>(() => undefined);
      },
      stall.timers,
      'unreachable',
    );
    expect(await stalled).toEqual({ ok: false, reason: 'unreachable' });
  });

  it('aborts the request signal only when the call times out', async () => {
    const stall = stallTimers();
    let kept: AbortSignal | null = null;
    await boundedCall(
      async (signal) => {
        kept = signal;
        return { ok: true, value: null };
      },
      stall.timers,
      'unreachable',
    );
    expect(kept && (kept as AbortSignal).aborted).toBe(false);
  });

  it('reads JSON through a schema, answering null for bad JSON or a mismatch', async () => {
    const schema = z.object({ a: z.number() });
    expect(await jsonOf(Response.json({ a: 1, b: 2 }), schema)).toEqual({ a: 1 });
    expect(await jsonOf(new Response('not json'), schema)).toBeNull();
    expect(await jsonOf(Response.json({ a: 'x' }), schema)).toBeNull();
  });
});
