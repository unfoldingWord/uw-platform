import { sign } from '@octokit/webhooks-methods';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IngestDeps } from './deps.ts';
import { githubSource } from './sources/github.ts';
import { zulipAssistantSource } from './sources/zulip-assistant.ts';
import { envelopesIn, FIXTURE_SECRET, harness } from './testing/deliver.ts';

const CAP_BYTES = 25 * 1024 * 1024;
const CHUNK_BYTES = 64 * 1024;
const READ_AHEAD_BYTES = 4 * CHUNK_BYTES;

function padding(total: number) {
  const chunk = new Uint8Array(CHUNK_BYTES).fill(0x20);
  const seen = { sent: 0, cancelled: false };
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (seen.sent >= total) {
        controller.close();
        return;
      }
      seen.sent += chunk.byteLength;
      controller.enqueue(chunk);
    },
    cancel() {
      seen.cancelled = true;
    },
  });
  return { body, seen };
}

function inPieces(bytes: Uint8Array, size: number): ReadableStream<Uint8Array> {
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.byteLength) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.slice(offset, offset + size));
      offset += size;
    },
  });
}

function streamedDelivery(
  body: ReadableStream<Uint8Array>,
  headers: Readonly<Record<string, string>>,
  path = '/webhooks/github',
): Request {
  return new Request(`https://ingest.test${path}`, {
    method: 'POST',
    headers: { 'x-github-event': 'pull_request', 'x-github-delivery': 'd-1', ...headers },
    body,
    duplex: 'half',
  } as RequestInit);
}

async function answer(response: Response) {
  return { status: response.status, json: await response.json() };
}

const tooLarge = { status: 413, json: { status: 'error', reason: 'payload_too_large' } };

function jsonOfBytes(bytes: number): string {
  const frame = '{"pad":""}';
  return `{"pad":"${'x'.repeat(bytes - frame.length)}"}`;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('a webhook body is read under the cap before its signature is checked', () => {
  it('refuses a chunked body over the cap that declares no length, without verifying or reading it all', async () => {
    const h = harness();
    const verify = vi.spyOn(githubSource, 'verify');
    const { body, seen } = padding(2 * CAP_BYTES);
    const response = await h.app.request(
      streamedDelivery(body, { 'x-hub-signature-256': 'sha256=00' }),
      undefined,
      h.env,
    );
    expect(await answer(response)).toEqual(tooLarge);
    expect(verify).not.toHaveBeenCalled();
    expect(seen.sent).toBeLessThanOrEqual(CAP_BYTES + READ_AHEAD_BYTES);
    expect(seen.cancelled).toBe(true);
    expect(h.queue.sent).toHaveLength(0);
    expect(h.ledger.keys.size).toBe(0);
  });

  it('refuses a body over the cap that understates its length, without verifying or reading it all', async () => {
    const h = harness();
    const verify = vi.spyOn(githubSource, 'verify');
    const { body, seen } = padding(2 * CAP_BYTES);
    const response = await h.app.request(
      streamedDelivery(body, { 'x-hub-signature-256': 'sha256=00', 'content-length': '2' }),
      undefined,
      h.env,
    );
    expect(await answer(response)).toEqual(tooLarge);
    expect(verify).not.toHaveBeenCalled();
    expect(seen.sent).toBeLessThanOrEqual(CAP_BYTES + READ_AHEAD_BYTES);
    expect(seen.cancelled).toBe(true);
  });
});

describe('the webhook body cap is exact and keeps the signed bytes', () => {
  it('refuses a correctly signed body one byte over the cap without verifying it', async () => {
    const h = harness();
    const verify = vi.spyOn(githubSource, 'verify');
    const raw = jsonOfBytes(CAP_BYTES + 1);
    const signature = await sign(FIXTURE_SECRET, raw);
    const response = await h.app.request(
      streamedDelivery(inPieces(new TextEncoder().encode(raw), CHUNK_BYTES), {
        'x-hub-signature-256': signature,
      }),
      undefined,
      h.env,
    );
    expect(await answer(response)).toEqual(tooLarge);
    expect(verify).not.toHaveBeenCalled();
  });

  it('verifies and accepts a chunked body of exactly the cap', async () => {
    const h = harness();
    const verify = vi.spyOn(githubSource, 'verify');
    const raw = jsonOfBytes(CAP_BYTES);
    const signature = await sign(FIXTURE_SECRET, raw);
    const response = await h.app.request(
      streamedDelivery(inPieces(new TextEncoder().encode(raw), CHUNK_BYTES), {
        'x-hub-signature-256': signature,
      }),
      undefined,
      h.env,
    );
    expect(await answer(response)).toEqual({ status: 202, json: { status: 'accepted' } });
    expect(verify).toHaveBeenCalledTimes(1);
    expect(verify.mock.calls[0]?.[1] === raw).toBe(true);
    expect(envelopesIn(h)).toMatchObject([{ deliveryId: 'd-1', payloadTruncated: true }]);
  });

  it('verifies the exact bytes when a character is split across two chunks', async () => {
    const h = harness();
    const raw = JSON.stringify({ action: 'opened', title: 'ééé 日本語 😀' });
    const signature = await sign(FIXTURE_SECRET, raw);
    const response = await h.app.request(
      streamedDelivery(inPieces(new TextEncoder().encode(raw), 3), {
        'x-hub-signature-256': signature,
      }),
      undefined,
      h.env,
    );
    expect(await answer(response)).toEqual({ status: 202, json: { status: 'accepted' } });
    expect(envelopesIn(h)[0]?.payload).toEqual(JSON.parse(raw));
  });
});

describe('a bot-token webhook body is read under the cap too', () => {
  it('refuses a body over the cap for a bot-token source before its token is looked up', async () => {
    const lookups: string[] = [];
    const openLedger: IngestDeps['openLedger'] = () => ({
      ledger: { claim: async () => true, release: async () => undefined },
      botTokens: {
        byBotEmail: async (botEmail) => {
          lookups.push(botEmail);
          return null;
        },
      },
      release: async () => undefined,
    });
    const h = harness({ openLedger });
    const verifyWith = vi.spyOn(zulipAssistantSource, 'verifyWith');
    const { body, seen } = padding(2 * CAP_BYTES);
    const response = await h.app.request(
      streamedDelivery(body, {}, '/webhooks/zulip-assistant'),
      undefined,
      h.env,
    );
    expect(await answer(response)).toEqual(tooLarge);
    expect(verifyWith).not.toHaveBeenCalled();
    expect(lookups).toEqual([]);
    expect(seen.sent).toBeLessThanOrEqual(CAP_BYTES + READ_AHEAD_BYTES);
  });
});
