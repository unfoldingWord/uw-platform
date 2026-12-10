import { z } from 'zod';
import type { ReplicaStore } from '@uw/sync-client/store';

export const ownedFileSchema = z.strictObject({
  path: z.string().min(1),
  pageId: z.string().nullable(),
  area: z.string(),
  version: z.number().int().nullable(),
  text: z.string().nullable(),
  next: z.string().nullable(),
});

export type OwnedFile = z.infer<typeof ownedFileSchema>;

export type FolderLedger = {
  listOwned(): Promise<OwnedFile[]>;
  putOwned(file: OwnedFile): Promise<void>;
  dropOwned(paths: readonly string[]): Promise<void>;
};

export type DesktopStore = ReplicaStore & FolderLedger;

export function tombstoneOf(file: OwnedFile): OwnedFile {
  return { ...file, version: null, text: null, next: null };
}
