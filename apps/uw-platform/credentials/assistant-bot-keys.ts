import { utf8 } from './base64.ts';
import type { DataKeys } from './data-keys.ts';
import { openValue, sealValue, type SealedValue } from './envelope.ts';
import { exposeSecret, secretOf, spendSecret, type Secret } from './secret.ts';

export type SealedBotKey = SealedValue;

export type BotKeyOwner = { readonly harnessId: string; readonly botUserId: number };

function contextOf(owner: BotKeyOwner) {
  return { assistantHarnessId: owner.harnessId, botUserId: owner.botUserId };
}

export async function sealBotKey(
  keys: DataKeys,
  owner: BotKeyOwner,
  apiKey: string,
): Promise<SealedBotKey | null> {
  const sealed = await sealValue(keys, contextOf(owner), utf8(apiKey));
  return sealed.ok ? sealed.sealed : null;
}

export async function openBotKey(
  keys: DataKeys,
  owner: BotKeyOwner,
  sealed: SealedBotKey,
): Promise<Secret<string> | null> {
  const opened = await openValue(keys, contextOf(owner), sealed);
  return opened.ok ? secretOf(opened.plaintext) : null;
}

export async function withBotKey<T>(
  keys: DataKeys,
  owner: BotKeyOwner & { readonly sealedKey: SealedBotKey },
  use: (apiKey: string) => Promise<T>,
): Promise<T | null> {
  const key = await openBotKey(keys, owner, owner.sealedKey);
  if (key === null) return null;
  try {
    return await use(exposeSecret(key));
  } finally {
    spendSecret(key);
  }
}
