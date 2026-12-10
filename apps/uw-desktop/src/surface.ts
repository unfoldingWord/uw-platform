import type { SurfaceBridge, SurfaceMessage } from './bridge.ts';
import type { Work } from './host.ts';

export type SurfaceDeps = {
  readonly bridge: SurfaceBridge;
  readonly work: Work;
  readonly draw: (path: string) => Promise<boolean>;
  readonly reachable: () => void;
  readonly sync: () => void;
  readonly tick: () => Promise<void>;
  readonly signInFailed: () => Promise<void>;
};

type Kind = SurfaceMessage['kind'];
type Handle = (deps: SurfaceDeps, message: SurfaceMessage) => Promise<void>;

async function drawn(deps: SurfaceDeps, message: SurfaceMessage): Promise<void> {
  if (message.kind !== 'draw') return;
  if (!(await deps.draw(message.path))) return;
  await deps.bridge.drawn(message.path).catch(() => undefined);
}

const syncAtOnce: Handle = async (deps) => deps.sync();

const reachable: Handle = async (deps) => {
  deps.reachable();
  deps.sync();
};

const handlers: { readonly [K in Kind]: Handle } = {
  draw: drawn,
  reachable,
  sync: syncAtOnce,
  tick: (deps) => deps.tick(),
  sign_in_failed: (deps) => deps.signInFailed(),
};

export function wireSurface(deps: SurfaceDeps): Promise<void> {
  return deps.bridge.listen((message) => {
    const handle = handlers[message.kind] as Handle | undefined;
    if (handle !== undefined) void deps.work.track(handle(deps, message));
  });
}
