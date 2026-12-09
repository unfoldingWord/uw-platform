import { invoke as shellInvoke } from '@tauri-apps/api/core';
import { z } from 'zod';
import { tauriFolder, type FolderBridge } from './folder/port.ts';

export type Invoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

export type PlatformRequest = {
  readonly method: string;
  readonly path: string;
  readonly body?: string;
};

const replySchema = z.strictObject({ status: z.number().int(), body: z.string() });
const signedInSchema = z.enum(['dev', 'signed_in']);
const signInStateSchema = z.enum(['dev', 'signed_in', 'signed_out']);

type PlatformReply = z.infer<typeof replySchema>;
export type SignInState = z.infer<typeof signInStateSchema>;

export type Bridge = {
  readonly platformFetch: (request: PlatformRequest) => Promise<PlatformReply>;
  readonly signIn: () => Promise<z.infer<typeof signedInSchema>>;
  readonly signOut: () => Promise<void>;
  readonly signInState: () => Promise<SignInState>;
  readonly openInBrowser: (path: string) => Promise<void>;
  readonly deviceName: () => Promise<string>;
  readonly platformOrigin: () => Promise<string>;
  readonly folder: FolderBridge;
};

export function tauriBridge(invoke: Invoke = shellInvoke): Bridge {
  const read = async <T>(schema: z.ZodType<T>, command: string): Promise<T> =>
    schema.parse(await invoke(command, {}));
  return {
    platformFetch: async (request) =>
      replySchema.parse(await invoke('platform_fetch', { request })),
    signIn: () => read(signedInSchema, 'sign_in'),
    signOut: async () => {
      await invoke('sign_out', {});
    },
    signInState: () => read(signInStateSchema, 'sign_in_state'),
    openInBrowser: async (path) => {
      await invoke('open_in_browser', { path });
    },
    deviceName: () => read(z.string(), 'device_name'),
    platformOrigin: () => read(z.string(), 'platform_origin'),
    folder: tauriFolder(invoke),
  };
}
