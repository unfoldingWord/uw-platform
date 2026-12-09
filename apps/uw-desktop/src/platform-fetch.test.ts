import { describe, expect, it } from 'vitest';
import { bridgeFetch } from './platform-fetch.ts';
import { fakeBridge } from './testing/fake-bridge.ts';

const post = { method: 'POST', body: '{"cursor":null}' };

describe('the sync engine reaches the platform through the shell', () => {
  it('sends the path, the method and the body, and reads the answer as JSON', async () => {
    const bridge = fakeBridge(() => ({ status: 200, json: { status: 'accepted' } }));
    const response = await bridgeFetch(bridge)('/api/sync/pull', post);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'accepted' });
    expect(bridge.requests).toEqual([
      { method: 'POST', path: '/api/sync/pull', body: '{"cursor":null}' },
    ]);
  });

  it('passes on a 401 from the shell, real or because no sign-in is kept, so the engine asks for a sign-in', async () => {
    const bridge = fakeBridge(() => ({ status: 401, json: null }));
    expect((await bridgeFetch(bridge)('/api/sync/pull', post)).status).toBe(401);
  });

  it('fails like a lost network when the shell could not reach the platform', async () => {
    const bridge = fakeBridge(() => 'network');
    await expect(bridgeFetch(bridge)('/api/sync/pull', post)).rejects.toThrow(TypeError);
  });

  it('answers an empty body for a status that carries none', async () => {
    const bridge = fakeBridge(() => ({ status: 204, json: null }));
    const response = await bridgeFetch(bridge)(new URL('tauri://localhost/api/sync/pull'), post);
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(bridge.requests.at(0)?.path).toBe('/api/sync/pull');
  });
});
