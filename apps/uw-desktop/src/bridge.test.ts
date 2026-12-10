import { describe, expect, it } from 'vitest';
import { tauriBridge, type SurfaceMessage } from './bridge.ts';

function fakeInvoke(answers: ReadonlyMap<string, unknown>) {
  const calls: [string, unknown][] = [];
  const invoke = async (command: string, args: Record<string, unknown> = {}) => {
    calls.push([command, args]);
    if (!answers.has(command)) throw 'not_sync_host';
    return answers.get(command);
  };
  return { invoke, calls };
}

function fakeEvents() {
  const heard: { name: string; handle: ((payload: unknown) => void) | null } = {
    name: '',
    handle: null,
  };
  const subscribe = async (name: string, handle: (payload: unknown) => void) => {
    heard.name = name;
    heard.handle = handle;
  };
  return { heard, subscribe };
}

const quiet = new Map<string, unknown>(
  [
    'surface_listening',
    'surface_drawn',
    'surface_show_live',
    'surface_back',
    'surface_dirty',
    'surface_probe_now',
    'host_report',
    'status_publish',
    'sign_out_finish',
  ].map((command) => [command, null]),
);

describe('the bridge to the desktop shell', () => {
  it('calls each shell command by name with its arguments', async () => {
    const { invoke, calls } = fakeInvoke(
      new Map<string, unknown>([
        ...quiet,
        ['platform_fetch', { status: 200, body: '{}' }],
        ['device_name', 'studio-laptop'],
        ['platform_origin', 'https://uw.example'],
      ]),
    );
    const bridge = tauriBridge(invoke, fakeEvents().subscribe);
    const request = { method: 'POST', path: '/api/sync/pull', body: '{}' };
    const view = { kind: 'up_to_date', at: 1, count: 0, action: 'none' } as const;
    expect(await bridge.platformFetch(request)).toEqual({ status: 200, body: '{}' });
    expect(await bridge.deviceName()).toBe('studio-laptop');
    expect(await bridge.platformOrigin()).toBe('https://uw.example');
    await bridge.surface.drawn('/wiki');
    await bridge.surface.showLive('/?uw-sign-in=1');
    await bridge.surface.back();
    await bridge.surface.dirty(true);
    await bridge.surface.probeNow();
    await bridge.surface.report('offline');
    await bridge.surface.publish(view);
    await bridge.surface.signOutFinish();
    expect(calls).toEqual([
      ['platform_fetch', { request }],
      ['device_name', {}],
      ['platform_origin', {}],
      ['surface_drawn', { path: '/wiki' }],
      ['surface_show_live', { path: '/?uw-sign-in=1' }],
      ['surface_back', {}],
      ['surface_dirty', { dirty: true }],
      ['surface_probe_now', {}],
      ['host_report', { outcome: 'offline' }],
      ['status_publish', { view }],
      ['sign_out_finish', {}],
    ]);
  });
});

describe('the bridge and what the shell no longer offers', () => {
  it('calls no sign-in command of the old shell', async () => {
    const { invoke, calls } = fakeInvoke(quiet);
    const bridge = tauriBridge(invoke, fakeEvents().subscribe);
    expect(Object.keys(bridge).sort()).toEqual([
      'deviceName',
      'folder',
      'platformFetch',
      'platformOrigin',
      'surface',
    ]);
    await bridge.surface.listen(() => undefined);
    const old = ['sign_in', 'sign_out', 'sign_in_state', 'open_in_browser'];
    expect(calls.filter(([command]) => old.includes(command))).toEqual([]);
  });
});

describe('the bridge and the messages of the shell', () => {
  it('listens for the messages of the shell before it says it listens', async () => {
    const { invoke, calls } = fakeInvoke(quiet);
    const { heard, subscribe } = fakeEvents();
    const bridge = tauriBridge(invoke, subscribe);
    const got: SurfaceMessage[] = [];
    await bridge.surface.listen((message) => got.push(message));
    expect(heard.name).toBe('uw-surface');
    expect(calls).toEqual([['surface_listening', {}]]);
    heard.handle?.({ kind: 'draw', path: '/wiki' });
    heard.handle?.({ kind: 'tick' });
    heard.handle?.({ kind: 'draw' });
    heard.handle?.({ kind: 'eval', script: 'x' });
    expect(got).toEqual([{ kind: 'draw', path: '/wiki' }, { kind: 'tick' }]);
  });

  it('refuses an answer the shell gives in a shape it does not know', async () => {
    const bridge = tauriBridge(
      fakeInvoke(new Map([['device_name', 7]])).invoke,
      fakeEvents().subscribe,
    );
    await expect(bridge.deviceName()).rejects.toThrow();
  });

  it('passes on the closed-set error a shell command refuses with', async () => {
    const bridge = tauriBridge(fakeInvoke(new Map()).invoke, fakeEvents().subscribe);
    await expect(bridge.surface.back()).rejects.toBe('not_sync_host');
  });
});
