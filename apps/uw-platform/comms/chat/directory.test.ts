import { describe, expect, it } from 'vitest';
import type { ZulipConfig } from '../../notify/zulip/config.ts';
import { zulipSite } from '../../notify/testing.ts';
import { chatWorld, describeChatDirectoryContract } from '../testing/chat-directory-contract.ts';
import { fakeZulipDirectory } from '../testing/fake-zulip-directory.ts';
import { memoryChatDirectory } from '../testing/memory-chat-directory.ts';
import { chatDirectory } from './directory.ts';

const config: ZulipConfig = {
  site: zulipSite,
  botEmail: 'harness-bot@chat.example.org',
  apiKey: 'fixture-api-key',
  channels: new Map([['80-89', '80-89 Tech & SLR']]),
};

function opened() {
  const api = fakeZulipDirectory(chatWorld);
  return { api, directory: chatDirectory(config, { fetcher: api.fetcher, timers: api.timers }) };
}

describeChatDirectoryContract('the Zulip API client', async () => {
  const { api, directory } = opened();
  return { directory, failNext: api.failNext };
});

describeChatDirectoryContract('the memory adapter', async () => memoryChatDirectory(chatWorld));

describe('the Zulip directory client', () => {
  it('reads with the bot basic auth and never sends a body', async () => {
    const { api, directory } = opened();
    await directory.streamId('80-89 Tech & SLR');
    await directory.members(11);
    await directory.users();
    expect(api.calls.map((call) => call.url)).toEqual([
      `${zulipSite}/api/v1/get_stream_id?stream=80-89+Tech+%26+SLR`,
      `${zulipSite}/api/v1/streams/11/members`,
      `${zulipSite}/api/v1/users`,
    ]);
    for (const call of api.calls) {
      expect(call.body).toBe('');
      expect(call.headers.get('authorization')).toBe(
        `Basic ${btoa('harness-bot@chat.example.org:fixture-api-key')}`,
      );
    }
  });
});
