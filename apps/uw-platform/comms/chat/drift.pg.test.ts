import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Principal } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { personWith } from '../../testing/collections.ts';
import { testServer, withAppDatabase } from '../../testing/postgres.ts';
import { chatDirectory, type ChatUser } from './directory.ts';
import { fakeZulipDirectory } from '../testing/fake-zulip-directory.ts';
import { memoryChatDirectory } from '../testing/memory-chat-directory.ts';
import { AREA, CHANNEL, chatAt, chatConfig } from '../../testing/chat.ts';
import { channelChecksFor, checkChannel, checkChannelNow, checkMappedChannels } from './drift.ts';

const outsider = 'outsider@partner.example';

function user(userId: number, email: string, bot = false): ChatUser {
  return { userId, email, fullName: email, active: true, bot };
}

async function people(db: Database) {
  const ed = await personWith(db, 'ed', [{ role: 'editor', area: AREA }]);
  const ana = await personWith(db, 'ana', [{ role: 'viewer', area: AREA }]);
  const admin = await personWith(db, 'adm', [{ role: 'admin', area: AREA }]);
  return { ed, ana, admin };
}

function worldOf(members: readonly Principal[]) {
  const users = [
    ...members.map((member, index) => user(201 + index, (member.email ?? '').toUpperCase())),
    user(301, outsider),
    user(302, 'harness-bot@chat.example.org', true),
  ];
  return {
    streams: [{ streamId: 11, name: CHANNEL, members: users.map((entry) => entry.userId) }],
    users,
  };
}

function ours(ids: readonly string[], made: readonly Principal[]): readonly string[] {
  const wanted = new Set(made.map((person) => person.personId));
  return ids.filter((id) => wanted.has(id));
}

function deps(directory: ReturnType<typeof chatDirectory> | null) {
  return { config: chatConfig, directory, newId: () => randomUUID(), at: chatAt };
}

async function provesDrift(db: Database) {
  const { ed, ana, admin } = await people(db);
  const fake = fakeZulipDirectory(worldOf([ed, admin]));
  const directory = chatDirectory(chatConfig ?? never(), fake);
  const check = await checkChannel(db, AREA, deps(directory));
  expect(check).toMatchObject({
    jdArea: AREA,
    channel: CHANNEL,
    outcome: 'drift',
    membersWithoutRead: [outsider],
  });
  expect(ours(check.readersMissing, [ed, ana, admin])).toEqual([ana.personId]);
  expect(fake.calls.every((call) => call.body === '')).toBe(true);
  expect(fake.calls.map((call) => new URL(call.url).pathname).sort()).toEqual([
    '/api/v1/get_stream_id',
    '/api/v1/streams/11/members',
    '/api/v1/users',
  ]);
  expect(await channelChecksFor(db, ed, AREA, chatAt)).toBeNull();
  expect(await channelChecksFor(db, admin, AREA, chatAt)).toEqual([
    expect.objectContaining({ outcome: 'drift', membersWithoutRead: [outsider] }),
  ]);
}

async function provesOutcomes(db: Database) {
  const { ed, ana, admin } = await people(db);
  const memory = memoryChatDirectory(worldOf([ed, ana, admin]));
  const check = await checkChannel(db, AREA, deps(memory.directory));
  expect(check).toMatchObject({ outcome: 'drift', membersWithoutRead: [outsider] });
  expect(ours(check.readersMissing, [ed, ana, admin])).toEqual([]);
  memory.failNext('unreachable');
  expect(await checkChannel(db, AREA, deps(memory.directory))).toMatchObject({
    outcome: 'zulip_unreachable',
  });
  expect(await checkChannel(db, '50-59', deps(memory.directory))).toMatchObject({
    outcome: 'not_mapped',
    channel: null,
  });
  expect(await checkChannel(db, AREA, deps(null))).toMatchObject({ outcome: 'not_wired' });
  const every = await checkMappedChannels(db, deps(memory.directory));
  expect(every.map((each) => [each.jdArea, each.outcome])).toEqual([
    [AREA, 'drift'],
    ['20-29', 'channel_unreadable'],
  ]);
  const command = { command: 'check_channel_now' as const, requestId: randomUUID(), jdArea: AREA };
  expect(await checkChannelNow(db, ed, command, deps(memory.directory))).toEqual({
    ok: false,
    reason: 'not_permitted',
  });
  expect(await checkChannelNow(db, admin, command, deps(memory.directory))).toMatchObject({
    ok: true,
    check: { outcome: 'drift' },
  });
}

function never(): never {
  throw new Error('the chat rig has a Zulip configuration');
}

describe.skipIf(!testServer)('channel drift is detected, never changed', () => {
  it('CM-6 drift lists missing readers and extra members, and writes nothing to Zulip', () =>
    withAppDatabase(provesDrift));
  it('records unreachable, unmapped and unwired checks, and only an area admin checks now', () =>
    withAppDatabase(provesOutcomes));
});
