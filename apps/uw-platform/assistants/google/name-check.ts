import { assistantAddressOf } from '@uw/contracts';
import type { Directory } from './directory.ts';

export type NameCheckSide = { readonly directory: Directory; readonly domain: string };
export type NameCheck = 'free' | 'taken' | 'unverifiable';

export async function assistantNameCheck(
  side: NameCheckSide,
  name: string,
  ownHarnessId: string | null,
): Promise<NameCheck> {
  const address = assistantAddressOf(name, side.domain);
  const user = await side.directory.user(address);
  if (!user.ok) return 'unverifiable';
  const owned = ownHarnessId !== null && user.value?.harnessId === ownHarnessId;
  if (user.value !== null && !owned) return 'taken';
  const group = await side.directory.group(address);
  if (!group.ok) return 'unverifiable';
  return group.value === null ? 'free' : 'taken';
}
