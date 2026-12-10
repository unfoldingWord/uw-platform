import { invoke as shellInvoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { z } from 'zod';
import type { SyncOutcome } from '@uw/sync-client/engine';
import type { StatusView } from '@uw/offline-ui/status-words';
import { tauriFolder, type FolderBridge } from './folder/port.ts';

export type Invoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;
export type Subscribe = (name: string, handle: (payload: unknown) => void) => Promise<void>;

export type PlatformRequest = {
  readonly method: string;
  readonly path: string;
  readonly body?: string;
};

const replySchema = z.strictObject({ status: z.number().int(), body: z.string() });

const surfaceMessageSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('draw'), path: z.string().startsWith('/') }),
  z.strictObject({ kind: z.literal('reachable') }),
  z.strictObject({ kind: z.literal('tick') }),
  z.strictObject({ kind: z.literal('sync') }),
  z.strictObject({ kind: z.literal('sign_in_failed') }),
]);

export type SurfaceMessage = z.infer<typeof surfaceMessageSchema>;

type PlatformReply = z.infer<typeof replySchema>;

const SURFACE_EVENT = 'uw-surface';

export type SurfaceBridge = {
  readonly listen: (handle: (message: SurfaceMessage) => void) => Promise<void>;
  readonly drawn: (path: string) => Promise<void>;
  readonly showLive: (path: string) => Promise<void>;
  readonly back: () => Promise<void>;
  readonly dirty: (dirty: boolean) => Promise<void>;
  readonly probeNow: () => Promise<void>;
  readonly report: (outcome: SyncOutcome) => Promise<void>;
  readonly publish: (view: StatusView) => Promise<void>;
  readonly signOutFinish: () => Promise<void>;
};

export type Bridge = {
  readonly platformFetch: (request: PlatformRequest) => Promise<PlatformReply>;
  readonly deviceName: () => Promise<string>;
  readonly platformOrigin: () => Promise<string>;
  readonly folder: FolderBridge;
  readonly surface: SurfaceBridge;
};

const tauriSubscribe: Subscribe = async (name, handle) => {
  await listen(name, (event) => handle(event.payload));
};

function heard(handle: (message: SurfaceMessage) => void) {
  return (payload: unknown): void => {
    const parsed = surfaceMessageSchema.safeParse(payload);
    if (parsed.success) handle(parsed.data);
  };
}

function tauriSurface(invoke: Invoke, subscribe: Subscribe): SurfaceBridge {
  const send =
    (command: string) =>
    async (args: Record<string, unknown> = {}): Promise<void> => {
      await invoke(command, args);
    };
  return {
    listen: async (handle) => {
      await subscribe(SURFACE_EVENT, heard(handle));
      await send('surface_listening')();
    },
    drawn: (path) => send('surface_drawn')({ path }),
    showLive: (path) => send('surface_show_live')({ path }),
    back: () => send('surface_back')(),
    dirty: (dirty) => send('surface_dirty')({ dirty }),
    probeNow: () => send('surface_probe_now')(),
    report: (outcome) => send('host_report')({ outcome }),
    publish: (view) => send('status_publish')({ view }),
    signOutFinish: () => send('sign_out_finish')(),
  };
}

export function tauriBridge(
  invoke: Invoke = shellInvoke,
  subscribe: Subscribe = tauriSubscribe,
): Bridge {
  const read = async <T>(schema: z.ZodType<T>, command: string): Promise<T> =>
    schema.parse(await invoke(command, {}));
  return {
    platformFetch: async (request) =>
      replySchema.parse(await invoke('platform_fetch', { request })),
    deviceName: () => read(z.string(), 'device_name'),
    platformOrigin: () => read(z.string(), 'platform_origin'),
    folder: tauriFolder(invoke),
    surface: tauriSurface(invoke, subscribe),
  };
}
