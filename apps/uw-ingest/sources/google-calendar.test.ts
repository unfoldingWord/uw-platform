import { describe, expect, it } from 'vitest';
import { envelopesIn, harness } from '../testing/deliver.ts';

const TOKEN = 'fixture-channel-token';

type Push = {
  readonly token?: string | null;
  readonly state?: string;
  readonly messageNumber?: string;
  readonly channelId?: string | null;
};

function pushHeaders(push: Push): Headers {
  const headers = new Headers({
    'x-goog-resource-id': 'fixture-resource-1',
    'x-goog-resource-state': push.state ?? 'exists',
    'x-goog-message-number': push.messageNumber ?? '7',
    'x-goog-resource-uri': 'https://calendar.example/calendars/primary/events',
  });
  const channelId = push.channelId === undefined ? 'fixture-channel-1' : push.channelId;
  if (channelId !== null) headers.set('x-goog-channel-id', channelId);
  const presented = push.token === undefined ? TOKEN : push.token;
  if (presented !== null) headers.set('x-goog-channel-token', presented);
  return headers;
}

function deliver(h: ReturnType<typeof harness>, push: Push = {}) {
  const env = { ...h.env, GOOGLE_CALENDAR_CHANNEL_TOKEN: TOKEN };
  return h.app.request(
    '/webhooks/google_calendar',
    { method: 'POST', headers: pushHeaders(push), body: '' },
    env,
  );
}

async function answer(response: Response) {
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

describe('the Google Calendar webhook source', () => {
  it('CM-8 google push with the channel token is queued from headers', async () => {
    const h = harness();
    expect(await answer(await deliver(h))).toEqual({ status: 202, json: { status: 'accepted' } });
    const [envelope] = envelopesIn(h);
    expect(envelope).toMatchObject({
      source: 'google_calendar',
      deliveryId: 'gcal:fixture-channel-1:7',
      event: 'exists',
      payloadTruncated: false,
      payload: {
        channelId: 'fixture-channel-1',
        resourceId: 'fixture-resource-1',
        resourceState: 'exists',
        messageNumber: '7',
      },
    });
    expect(JSON.stringify(h.queue.sent)).not.toContain(TOKEN);
    expect(await answer(await deliver(h))).toEqual({
      status: 409,
      json: { status: 'error', reason: 'replayed' },
    });
    expect((await deliver(h, { state: 'sync', messageNumber: '1' })).status).toBe(202);
    expect(envelopesIn(h).at(-1)).toMatchObject({ deliveryId: 'gcal:fixture-channel-1:1' });
  });
});

describe('the Google Calendar webhook source refusals', () => {
  it('CM-8 google push with a wrong token is refused', async () => {
    const cases: [Push, number, string][] = [
      [{ token: 'not-the-token' }, 401, 'bad_signature'],
      [{ token: `${TOKEN}x` }, 401, 'bad_signature'],
      [{ token: null }, 401, 'unsigned'],
      [{ state: 'deleted' }, 400, 'malformed_delivery'],
      [{ channelId: null }, 400, 'malformed_delivery'],
      [{ messageNumber: 'seven' }, 400, 'malformed_delivery'],
    ];
    for (const [push, status, reason] of cases) {
      const h = harness();
      expect(await answer(await deliver(h, push))).toEqual({
        status,
        json: { status: 'error', reason },
      });
      expect(h.queue.sent).toHaveLength(0);
      expect(h.ledger.keys.size).toBe(0);
    }
  });

  it('refuses with source_not_configured when the channel token is absent', async () => {
    const h = harness();
    const response = await h.app.request(
      '/webhooks/google_calendar',
      { method: 'POST', headers: pushHeaders({}), body: '' },
      h.env,
    );
    expect(await answer(response)).toEqual({
      status: 503,
      json: { status: 'error', reason: 'source_not_configured' },
    });
  });
});
