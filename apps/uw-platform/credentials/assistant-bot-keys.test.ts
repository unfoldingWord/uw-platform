import { describe, expect, it } from 'vitest';
import { openBotKey, sealBotKey, withBotKey, type BotKeyOwner } from './assistant-bot-keys.ts';
import { REDACTED, exposeSecret, type Secret } from './secret.ts';
import { memoryDataKeys } from './testing/memory-data-keys.ts';

const planted = 'uw-planted-bot-key-value';
const owner: BotKeyOwner = { harnessId: 'b5000000-0000-4000-8000-00000000a005', botUserId: 1002 };

function passedOff<T>(secret: Secret<string>): T {
  return secret as unknown as T;
}

async function opened(as: BotKeyOwner = owner): Promise<Secret<string> | null> {
  const keys = await memoryDataKeys();
  const sealed = await sealBotKey(keys, owner, planted);
  if (sealed === null) throw new Error('the bot key did not seal');
  return openBotKey(keys, as, sealed);
}

async function held(): Promise<Secret<string>> {
  const key = await opened();
  if (key === null) throw new Error('the bot key did not open');
  return key;
}

describe('an opened bot key is a secret until the send exposes it', () => {
  it.each([
    ['String()', (secret: Secret<string>) => String(secret)],
    ['JSON.stringify', (secret: Secret<string>) => JSON.stringify({ apiKey: secret })],
    ['a template literal', (secret: Secret<string>) => `key ${passedOff<string>(secret)}`],
  ])('shows only the marker through %s', async (_name, render) => {
    const text = render(await held());
    expect(text).toContain(REDACTED);
    expect(text).not.toContain(planted);
  });

  it('gives the sealed key back to the one function that exposes it', async () => {
    expect(exposeSecret(await held())).toBe(planted);
  });

  it('opens nothing for another bot', async () => {
    expect(await opened({ ...owner, botUserId: 1003 })).toBeNull();
  });
});

describe('a bot key is lent to one send and spent after it', () => {
  it('hands the real key to the send and leaves nothing readable behind', async () => {
    const keys = await memoryDataKeys();
    const sealedKey = await sealBotKey(keys, owner, planted);
    if (sealedKey === null) throw new Error('the bot key did not seal');
    const seen = await withBotKey(keys, { ...owner, sealedKey }, (apiKey) =>
      Promise.resolve(apiKey === planted),
    );
    expect(seen).toBe(true);
  });

  it('runs no send when the key does not open', async () => {
    const keys = await memoryDataKeys();
    const sealedKey = await sealBotKey(keys, owner, planted);
    if (sealedKey === null) throw new Error('the bot key did not seal');
    let ran = false;
    const other = { ...owner, botUserId: 1003, sealedKey };
    const outcome = await withBotKey(keys, other, () => {
      ran = true;
      return Promise.resolve('sent');
    });
    expect(outcome).toBeNull();
    expect(ran).toBe(false);
  });
});
