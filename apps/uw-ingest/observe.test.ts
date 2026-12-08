import { describe, expect, it } from 'vitest';
import { harness } from './testing/deliver.ts';

describe('every ingest response keeps the caller on HTTPS', () => {
  it('an answered, a refused and an unmatched request each carry Strict-Transport-Security without preload', async () => {
    const h = harness();
    const responses = [
      await h.app.request('https://ingest.example/health', {}, h.env),
      await h.app.request('https://ingest.example/webhooks/github', { method: 'POST' }, h.env),
      await h.app.request('https://ingest.example/nowhere', {}, h.env),
    ];
    expect(responses.map((response) => response.status)).toEqual([200, 401, 404]);
    for (const response of responses) {
      expect(response.headers.get('strict-transport-security')).toBe(
        'max-age=63072000; includeSubDomains',
      );
    }
  });
});
