import { describe, expect, it } from 'vitest';
import recording from '../fixtures/zoom/recording.completed.json' with { type: 'json' };
import { envelopesIn, harness } from '../testing/deliver.ts';

const SECRET = 'fixture-zoom-secret';
const body = JSON.stringify(recording);
const validation = JSON.stringify({
  event: 'endpoint.url_validation',
  event_ts: 1790000000123,
  payload: { plainToken: 'qgg8vlvZRS6UYooatFL8Aw' },
});

async function hmacHex(key: string, message: string): Promise<string> {
  const encoder = new TextEncoder();
  const imported = await crypto.subtle.importKey(
    'raw',
    encoder.encode(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signed = await crypto.subtle.sign('HMAC', imported, encoder.encode(message));
  return Array.from(new Uint8Array(signed), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

type Signing = { readonly secret?: string; readonly timestamp?: number; readonly signed?: boolean };

async function deliver(h: ReturnType<typeof harness>, raw: string, signing: Signing = {}) {
  const timestamp = String(signing.timestamp ?? nowSeconds());
  const headers = new Headers({ 'content-type': 'application/json' });
  if (signing.signed !== false) {
    const signature = await hmacHex(signing.secret ?? SECRET, `v0:${timestamp}:${raw}`);
    headers.set('x-zm-request-timestamp', timestamp);
    headers.set('x-zm-signature', `v0=${signature}`);
  }
  const env = { ...h.env, ZOOM_WEBHOOK_SECRET: SECRET };
  return h.app.request('/webhooks/zoom', { method: 'POST', headers, body: raw }, env);
}

async function answer(response: Response) {
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

describe('the Zoom webhook source', () => {
  it('CM-7 zoom delivery with a valid v0 signature is queued with download tokens redacted', async () => {
    const h = harness();
    const accepted = await answer(await deliver(h, body));
    expect(accepted).toEqual({ status: 202, json: { status: 'accepted' } });
    const [envelope] = envelopesIn(h);
    expect(envelope).toMatchObject({
      source: 'zoom',
      deliveryId: 'zoom:recording.completed:4444AAAiAAAAAiAiAiiAii==',
      event: 'recording.completed',
      payloadTruncated: false,
      payload: {
        event: 'recording.completed',
        payload: {
          object: {
            uuid: '4444AAAiAAAAAiAiAiiAii==',
            recording_files: [
              { id: 'file-video-1', file_type: 'MP4' },
              { id: 'file-transcript-1', file_type: 'TRANSCRIPT' },
            ],
          },
        },
      },
    });
    const queued = JSON.stringify(h.queue.sent);
    expect(queued).not.toContain('download_token');
    expect(queued).not.toContain('download_url');
    expect(queued).not.toContain('fixture-download-token-7c2e');
    expect(queued).not.toContain('fixture-url-token');
    expect(queued).not.toContain('share_url');
    expect(await answer(await deliver(h, body))).toEqual({
      status: 409,
      json: { status: 'error', reason: 'replayed' },
    });
  });
});

describe('the Zoom webhook source refusals', () => {
  it('CM-7 zoom delivery older than 300 s is refused stale_delivery', async () => {
    const h = harness();
    const stale = await answer(await deliver(h, body, { timestamp: nowSeconds() - 301 }));
    expect(stale).toEqual({ status: 401, json: { status: 'error', reason: 'stale_delivery' } });
    const ahead = await answer(await deliver(h, body, { timestamp: nowSeconds() + 301 }));
    expect(ahead).toEqual({ status: 401, json: { status: 'error', reason: 'stale_delivery' } });
    expect(h.queue.sent).toHaveLength(0);
    expect(h.ledger.keys.size).toBe(0);
  });
});

describe('the Zoom url_validation challenge', () => {
  it('CM-7 url_validation is answered 200 only after the signature verifies', async () => {
    const h = harness();
    const answered = await answer(await deliver(h, validation, { timestamp: nowSeconds() }));
    expect(answered).toEqual({
      status: 200,
      json: {
        plainToken: 'qgg8vlvZRS6UYooatFL8Aw',
        encryptedToken: await hmacHex(SECRET, 'qgg8vlvZRS6UYooatFL8Aw'),
      },
    });
    expect(h.queue.sent).toHaveLength(0);
    expect(h.ledger.keys.size).toBe(0);
    const forged = await answer(await deliver(h, validation, { secret: 'another-secret' }));
    expect(forged).toEqual({ status: 401, json: { status: 'error', reason: 'bad_signature' } });
  });

  it('CM-7 an unsigned url_validation is refused, not answered', async () => {
    const h = harness();
    const response = await deliver(h, validation, { signed: false });
    const text = await response.text();
    expect(response.status).toBe(401);
    expect(JSON.parse(text)).toEqual({ status: 'error', reason: 'unsigned' });
    expect(text).not.toContain('encryptedToken');
    expect(h.queue.sent).toHaveLength(0);
  });
});

describe('the Zoom webhook source tampering', () => {
  it('refuses a body changed after signing, an unknown event and a bad timestamp', async () => {
    const timestamp = String(nowSeconds());
    const signature = await hmacHex(SECRET, `v0:${timestamp}:${body}`);
    const tampered = new Headers({
      'x-zm-request-timestamp': timestamp,
      'x-zm-signature': `v0=${signature}`,
    });
    const h = harness();
    const changed = await h.app.request(
      '/webhooks/zoom',
      { method: 'POST', headers: tampered, body: `${body} ` },
      { ...h.env, ZOOM_WEBHOOK_SECRET: SECRET },
    );
    expect(await answer(changed)).toEqual({
      status: 401,
      json: { status: 'error', reason: 'bad_signature' },
    });
    const unknown = JSON.stringify({ event: 'meeting.started', event_ts: 1, payload: {} });
    expect(await answer(await deliver(h, unknown))).toEqual({
      status: 400,
      json: { status: 'error', reason: 'malformed_delivery' },
    });
    const wordTimestamp = new Headers({
      'x-zm-request-timestamp': 'soon',
      'x-zm-signature': `v0=${await hmacHex(SECRET, `v0:soon:${body}`)}`,
    });
    const worded = await h.app.request(
      '/webhooks/zoom',
      { method: 'POST', headers: wordTimestamp, body },
      { ...h.env, ZOOM_WEBHOOK_SECRET: SECRET },
    );
    expect(await answer(worded)).toEqual({
      status: 400,
      json: { status: 'error', reason: 'malformed_delivery' },
    });
    expect(h.queue.sent).toHaveLength(0);
  });

  it('refuses with source_not_configured when the Zoom secret is absent', async () => {
    const h = harness();
    const response = await h.app.request('/webhooks/zoom', { method: 'POST', body }, h.env);
    expect(await answer(response)).toEqual({
      status: 503,
      json: { status: 'error', reason: 'source_not_configured' },
    });
  });
});
