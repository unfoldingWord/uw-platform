import { z } from 'zod';
import type { FolderLedger, OwnedFile } from '../store/owned-files.ts';

export const LEFT_AWAY =
  'The folder you used before could not be reached, so the files the app put there are still in it. If you choose that folder again, the app brings those files up to date, sends any changes you made in them, and deletes the files of pages it no longer keeps.';

const parkedKey = z.tuple([z.string().min(1), z.string().min(1)]);

function keyOf(path: string): readonly [string, string] | null {
  if (!path.startsWith('[')) return null;
  try {
    const parsed = parkedKey.safeParse(JSON.parse(path));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function isParked(file: OwnedFile): boolean {
  return keyOf(file.path) !== null;
}

export async function inFolder(ledger: FolderLedger): Promise<OwnedFile[]> {
  return (await ledger.listOwned()).filter((file) => !isParked(file));
}

export async function park(ledger: FolderLedger, root: string): Promise<boolean> {
  const files = await inFolder(ledger);
  for (const file of files) {
    await ledger.putOwned({ ...file, path: JSON.stringify([root, file.path]) });
  }
  await ledger.dropOwned(files.map((file) => file.path));
  return files.length > 0;
}

export async function unpark(ledger: FolderLedger, root: string): Promise<void> {
  const back = (await ledger.listOwned()).flatMap((file) => {
    const key = keyOf(file.path);
    return key?.[0] === root ? [{ file, path: key[1] }] : [];
  });
  for (const { file, path } of back) await ledger.putOwned({ ...file, path });
  await ledger.dropOwned(back.map(({ file }) => file.path));
}
