import { describe, expect, it } from 'vitest';
import { postJson } from './http.ts';
import { fakeServer } from './testing/server.ts';

describe('posting to the server', () => {
  it('sends JSON without following a redirect and reads the answer', async () => {
    const server = fakeServer(() => ({ status: 409, json: { status: 'error', reason: 'x' } }));
    expect(await postJson(server.fetch, '/api/sync/pull', { a: 1 })).toEqual({
      kind: 'answered',
      status: 409,
      body: { status: 'error', reason: 'x' },
    });
    expect(server.calls).toEqual([{ path: '/api/sync/pull', body: { a: 1 }, redirect: 'manual' }]);
  });

  it('is signed out on a redirect, an opaque redirect or a 401', async () => {
    const opaque = Object.defineProperty(new Response(null), 'type', { value: 'opaqueredirect' });
    const send: typeof fetch = () => Promise.resolve(opaque);
    expect(await postJson(send, '/p', {})).toEqual({ kind: 'signed_out' });
    expect(await postJson(fakeServer(() => 'redirect').fetch, '/p', {})).toEqual({
      kind: 'signed_out',
    });
    expect(await postJson(fakeServer(() => 'unauthorized').fetch, '/p', {})).toEqual({
      kind: 'signed_out',
    });
  });

  it('is a network failure when the fetch rejects, and a null body when it is not JSON', async () => {
    expect(await postJson(fakeServer(() => 'network').fetch, '/p', {})).toEqual({
      kind: 'network',
    });
    const text: typeof fetch = () => Promise.resolve(new Response('oops', { status: 502 }));
    expect(await postJson(text, '/p', {})).toEqual({ kind: 'answered', status: 502, body: null });
  });
});
