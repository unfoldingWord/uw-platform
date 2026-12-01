import { describe, expect, it } from 'vitest';
import type { ChatDirectory, ChatUser } from '../chat/directory.ts';

export type ChatWorld = {
  readonly streams: readonly {
    readonly streamId: number;
    readonly name: string;
    readonly members: readonly number[];
  }[];
  readonly users: readonly ChatUser[];
};

export type DirectoryFailure = 'unreachable' | 'garbage' | 'stall';

export type DirectorySubject = {
  readonly directory: ChatDirectory;
  failNext(failure: DirectoryFailure): void;
};

export const chatWorld: ChatWorld = {
  streams: [
    { streamId: 11, name: '80-89 Tech & SLR', members: [101, 102] },
    { streamId: 12, name: '20-29 Translation', members: [102, 103] },
  ],
  users: [
    { userId: 101, email: 'ana@unfoldingword.org', fullName: 'Ana Lima', active: true, bot: false },
    {
      userId: 102,
      email: 'ben@unfoldingword.org',
      fullName: 'Ben Okafor',
      active: true,
      bot: false,
    },
    {
      userId: 103,
      email: 'harness-bot@chat.example.org',
      fullName: 'Harness bot',
      active: true,
      bot: true,
    },
    {
      userId: 104,
      email: 'old@unfoldingword.org',
      fullName: 'Former Staff',
      active: false,
      bot: false,
    },
  ],
};

function reading(open: () => Promise<DirectorySubject>): void {
  it('chat directory exposes only streamId, members and users', async () => {
    const { directory } = await open();
    expect(Object.keys(directory).sort()).toEqual(['members', 'streamId', 'users']);
  });

  it('finds a channel id by its name, and refuses a channel it cannot read', async () => {
    const { directory } = await open();
    expect(await directory.streamId('20-29 Translation')).toEqual({ ok: true, value: 12 });
    expect(await directory.streamId('99-99 Private')).toEqual({
      ok: false,
      reason: 'channel_unreadable',
    });
  });

  it('lists the members of a channel by user id', async () => {
    const { directory } = await open();
    expect(await directory.members(11)).toEqual({ ok: true, value: [101, 102] });
    expect(await directory.members(999)).toEqual({ ok: false, reason: 'channel_unreadable' });
  });

  it('lists users with their real email, name, and whether they are active or a bot', async () => {
    const { directory } = await open();
    expect(await directory.users()).toEqual({ ok: true, value: chatWorld.users });
  });
}

function failing(open: () => Promise<DirectorySubject>): void {
  it.each(['unreachable', 'stall', 'garbage'] as const)(
    'every client returns a closed refusal, never throws, on %s',
    async (failure) => {
      const subject = await open();
      const refused = { ok: false, reason: 'zulip_unreachable' };
      subject.failNext(failure);
      expect(await subject.directory.streamId('20-29 Translation')).toEqual(refused);
      subject.failNext(failure);
      expect(await subject.directory.members(11)).toEqual(refused);
      subject.failNext(failure);
      expect(await subject.directory.users()).toEqual(refused);
    },
  );
}

export function describeChatDirectoryContract(
  adapter: string,
  open: () => Promise<DirectorySubject>,
): void {
  describe(`CM-6 chat directory contract on ${adapter}`, () => {
    reading(open);
    failing(open);
  });
}
