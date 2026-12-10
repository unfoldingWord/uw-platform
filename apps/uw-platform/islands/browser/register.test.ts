import { describe, expect, it } from 'vitest';
import { inApp, registerWorker, type Workers } from './register.ts';

type Rig = {
  readonly workers: Workers;
  readonly registered: string[];
  readonly unregistered: string[];
};

function rig(existing: readonly string[]): Rig {
  const registered: string[] = [];
  const unregistered: string[] = [];
  const workers: Workers = {
    serviceWorker: {
      register: (url) => {
        registered.push(url);
        return Promise.resolve();
      },
      getRegistrations: () =>
        Promise.resolve(
          existing.map((scope) => ({
            unregister: () => {
              unregistered.push(scope);
              return Promise.resolve(true);
            },
          })),
        ),
    },
  };
  return { workers, registered, unregistered };
}

describe('OF the service worker stays out of the desktop app', () => {
  it('knows the app only by a global isTauri that is exactly true', () => {
    expect(inApp({ isTauri: true })).toBe(true);
    expect(inApp({})).toBe(false);
    expect(inApp({ isTauri: 'true' })).toBe(false);
    expect(inApp({ isTauri: 1 })).toBe(false);
  });

  it('in the app no worker registers and existing ones are unregistered', async () => {
    const world = rig(['/', '/old']);
    await registerWorker(world.workers, true);
    expect(world.registered).toEqual([]);
    expect(world.unregistered).toEqual(['/', '/old']);
  });

  it('in a browser the worker registers and nothing is unregistered', async () => {
    const world = rig(['/']);
    await registerWorker(world.workers, false);
    expect(world.registered).toEqual(['/sw.js']);
    expect(world.unregistered).toEqual([]);
  });

  it('does nothing where there are no service workers', async () => {
    await expect(registerWorker({}, true)).resolves.toBeUndefined();
    await expect(registerWorker({}, false)).resolves.toBeUndefined();
  });

  it('keeps going when the browser refuses to list or unregister a worker', async () => {
    const refusing: Workers = {
      serviceWorker: {
        register: () => Promise.reject(new Error('refused')),
        getRegistrations: () => Promise.reject(new Error('refused')),
      },
    };
    await expect(registerWorker(refusing, true)).resolves.toBeUndefined();
    await expect(registerWorker(refusing, false)).resolves.toBeUndefined();
  });
});
