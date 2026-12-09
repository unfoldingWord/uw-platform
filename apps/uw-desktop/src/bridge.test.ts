import { describe, expect, it } from 'vitest';
import { tauriBridge } from './bridge.ts';

function fakeInvoke(answers: ReadonlyMap<string, unknown>) {
  const calls: [string, unknown][] = [];
  const invoke = async (command: string, args: Record<string, unknown> = {}) => {
    calls.push([command, args]);
    if (!answers.has(command)) throw 'not_local';
    return answers.get(command);
  };
  return { invoke, calls };
}

describe('the bridge to the desktop shell', () => {
  it('calls each shell command by name with its arguments', async () => {
    const { invoke, calls } = fakeInvoke(
      new Map<string, unknown>([
        ['platform_fetch', { status: 200, body: '{}' }],
        ['sign_in', 'signed_in'],
        ['sign_out', null],
        ['sign_in_state', 'signed_out'],
        ['open_in_browser', null],
        ['device_name', 'studio-laptop'],
        ['platform_origin', 'https://uw.example'],
      ]),
    );
    const bridge = tauriBridge(invoke);
    const request = { method: 'POST', path: '/api/sync/pull', body: '{}' };
    expect(await bridge.platformFetch(request)).toEqual({ status: 200, body: '{}' });
    expect(await bridge.signIn()).toBe('signed_in');
    await bridge.signOut();
    expect(await bridge.signInState()).toBe('signed_out');
    await bridge.openInBrowser('/agents');
    expect(await bridge.deviceName()).toBe('studio-laptop');
    expect(await bridge.platformOrigin()).toBe('https://uw.example');
    expect(calls).toEqual([
      ['platform_fetch', { request }],
      ['sign_in', {}],
      ['sign_out', {}],
      ['sign_in_state', {}],
      ['open_in_browser', { path: '/agents' }],
      ['device_name', {}],
      ['platform_origin', {}],
    ]);
  });

  it('refuses an answer the shell gives in a shape it does not know', async () => {
    const bridge = tauriBridge(fakeInvoke(new Map([['sign_in_state', 'maybe']])).invoke);
    await expect(bridge.signInState()).rejects.toThrow();
  });

  it('passes on the closed-set error a shell command refuses with', async () => {
    const bridge = tauriBridge(fakeInvoke(new Map()).invoke);
    await expect(bridge.signIn()).rejects.toBe('not_local');
  });
});
