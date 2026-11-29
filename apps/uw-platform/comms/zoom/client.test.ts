import { describe, expect, it } from 'vitest';
import { recordingFetch } from '../../notify/testing.ts';
import { stallTimers } from '../testing/stall-timers.ts';
import { fakeZoomApi, fakeZoomConfig } from '../testing/fake-zoom-api.ts';
import { describeZoomContract, zoomWorld } from '../testing/zoom-contract.ts';
import { zoomRecordings } from './client.ts';

describeZoomContract('the Zoom API client', async () => {
  const api = fakeZoomApi(zoomWorld);
  return {
    zoom: zoomRecordings(fakeZoomConfig, { fetcher: api.fetcher, timers: api.timers }),
    failNext: api.failNext,
  };
});

const firstUuid = zoomWorld.meetings[0]?.uuid ?? '';

describe('the Zoom API client', () => {
  it('zoom client takes an account-credentials token and lists recording files', async () => {
    const api = fakeZoomApi(zoomWorld);
    const zoom = zoomRecordings(fakeZoomConfig, { fetcher: api.fetcher, timers: api.timers });
    const outcome = await zoom.recordingsOf(firstUuid);
    expect(outcome.ok && outcome.value.files).toHaveLength(3);
    const [token, list] = api.calls;
    expect(token?.url).toBe('https://zoom.us/oauth/token');
    expect(token?.method).toBe('POST');
    expect(Object.fromEntries(new URLSearchParams(token?.body))).toEqual({
      grant_type: 'account_credentials',
      account_id: 'fixture-account',
    });
    expect(list?.url).toBe(
      `https://api.zoom.us/v2/meetings/${encodeURIComponent(firstUuid)}/recordings`,
    );
    expect(list?.authorization).toBe('Bearer fake-zoom-token-1');
  });

  it('double-encodes a uuid that starts with a slash or holds two slashes', async () => {
    const api = fakeZoomApi(zoomWorld);
    const zoom = zoomRecordings(fakeZoomConfig, { fetcher: api.fetcher, timers: api.timers });
    await zoom.recordingsOf('/ajXp112QmuoKj4854875==');
    expect(api.calls[1]?.url).toBe(
      'https://api.zoom.us/v2/meetings/%252FajXp112QmuoKj4854875%253D%253D/recordings',
    );
  });
});

describe('the Zoom API client token and links', () => {
  it('takes one token per client and holds it only in memory', async () => {
    const api = fakeZoomApi(zoomWorld);
    const zoom = zoomRecordings(fakeZoomConfig, { fetcher: api.fetcher, timers: api.timers });
    await zoom.recordingsOf(firstUuid);
    await zoom.transcriptVtt(firstUuid);
    await zoom.open(firstUuid, 'file-audio-1');
    expect(api.tokensIssued()).toBe(1);
  });

  it('answers refused when Zoom refuses the account credentials', async () => {
    const api = fakeZoomApi(zoomWorld);
    const wrong = { ...fakeZoomConfig, clientSecret: 'not-the-secret' };
    const zoom = zoomRecordings(wrong, { fetcher: api.fetcher, timers: api.timers });
    expect(await zoom.recordingsOf(firstUuid)).toEqual({ ok: false, reason: 'refused' });
  });

  it('refuses a download link outside zoom.us without sending the token there', async () => {
    const listing = {
      uuid: firstUuid,
      id: 1,
      recording_files: [
        {
          id: 'f1',
          file_type: 'M4A',
          file_size: 3,
          download_url: 'https://elsewhere.example.org/f1',
        },
      ],
    };
    const recorded = recordingFetch((url) =>
      url === 'https://zoom.us/oauth/token'
        ? Response.json({ access_token: 't', token_type: 'bearer', expires_in: 3599 })
        : Response.json(listing),
    );
    const zoom = zoomRecordings(fakeZoomConfig, {
      fetcher: recorded.fetcher,
      timers: stallTimers().timers,
    });
    expect(await zoom.open(firstUuid, 'f1')).toEqual({ ok: false, reason: 'refused' });
    expect(recorded.calls.map((call) => call.url)).not.toContain(
      'https://elsewhere.example.org/f1',
    );
  });
});
