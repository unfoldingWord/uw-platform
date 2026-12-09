import { z } from 'zod';

export type FolderPort = {
  readonly list: () => Promise<string[]>;
  readonly read: (path: string) => Promise<string | null>;
  readonly write: (path: string, text: string) => Promise<void>;
  readonly remove: (path: string) => Promise<void>;
};

export type FolderChanges = { readonly settled: string[]; readonly waiting: string[] };

export type FolderBridge = FolderPort & {
  readonly current: () => Promise<string | null>;
  readonly choose: (path: string) => Promise<string>;
  readonly forget: () => Promise<void>;
  readonly changes: () => Promise<FolderChanges>;
};

type Invoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

const paths = z.array(z.string());
const changesSchema = z.strictObject({ settled: paths, waiting: paths });

export function tauriFolder(invoke: Invoke): FolderBridge {
  const done = async (command: string, args: Record<string, unknown> = {}): Promise<void> => {
    await invoke(command, args);
  };
  return {
    list: async () => paths.parse(await invoke('folder_list', {})),
    read: async (path) =>
      z
        .string()
        .nullable()
        .parse(await invoke('folder_read', { path })),
    write: (path, text) => done('folder_write', { path, text }),
    remove: (path) => done('folder_remove', { path }),
    current: async () =>
      z
        .string()
        .nullable()
        .parse(await invoke('folder_current', {})),
    choose: async (path) => z.string().parse(await invoke('folder_choose', { path })),
    forget: () => done('folder_forget'),
    changes: async () => changesSchema.parse(await invoke('folder_changes', {})),
  };
}
