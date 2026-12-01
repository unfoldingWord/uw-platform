import { z } from 'zod';
import type { ZulipConfig } from '../../notify/zulip/config.ts';
import {
  boundedCall,
  jsonOf,
  refusal,
  success,
  type OutboundDeps,
  type Outcome,
} from '../outbound/bounded.ts';

type DirectoryRefusal = 'channel_unreadable' | 'zulip_unreachable';
export type DirectoryOutcome<T> = Outcome<T, DirectoryRefusal>;

export type ChatUser = {
  readonly userId: number;
  readonly email: string;
  readonly fullName: string;
  readonly active: boolean;
  readonly bot: boolean;
};

export type ChatDirectory = {
  streamId(name: string): Promise<DirectoryOutcome<number>>;
  members(streamId: number): Promise<DirectoryOutcome<readonly number[]>>;
  users(): Promise<DirectoryOutcome<readonly ChatUser[]>>;
};

const userId = z.number().int().min(1);
const streamIdAnswer = z.object({ result: z.literal('success'), stream_id: userId });
const membersAnswer = z.object({
  result: z.literal('success'),
  subscribers: z.array(userId).max(100_000),
});
const usersAnswer = z.object({
  result: z.literal('success'),
  members: z
    .array(
      z.object({
        user_id: userId,
        email: z.string().min(3).max(254),
        delivery_email: z.string().max(254).nullable().optional(),
        full_name: z.string().max(200),
        is_active: z.boolean(),
        is_bot: z.boolean(),
      }),
    )
    .max(100_000),
});

type Read<S extends z.ZodType> = {
  readonly path: string;
  readonly schema: S;
  readonly refused: DirectoryRefusal;
};

function reader(config: ZulipConfig, deps: OutboundDeps) {
  const authorization = `Basic ${btoa(`${config.botEmail}:${config.apiKey}`)}`;
  return <S extends z.ZodType>(read: Read<S>) =>
    boundedCall<z.infer<S>, DirectoryRefusal>(
      async (signal) => {
        const answer = await deps.fetcher(`${config.site}/api/v1${read.path}`, {
          method: 'GET',
          headers: { authorization },
          signal,
        });
        if (answer.status >= 500) return refusal('zulip_unreachable');
        if (answer.status !== 200) return refusal(read.refused);
        const parsed = await jsonOf(answer, read.schema);
        return parsed === null ? refusal('zulip_unreachable') : success(parsed);
      },
      deps.timers,
      'zulip_unreachable',
    );
}

function userOf(member: z.infer<typeof usersAnswer>['members'][number]): ChatUser {
  return {
    userId: member.user_id,
    email: member.delivery_email ?? member.email,
    fullName: member.full_name,
    active: member.is_active,
    bot: member.is_bot,
  };
}

export function chatDirectory(config: ZulipConfig, deps: OutboundDeps): ChatDirectory {
  const read = reader(config, deps);
  return {
    streamId: async (name) => {
      const path = `/get_stream_id?${new URLSearchParams({ stream: name }).toString()}`;
      const outcome = await read({ path, schema: streamIdAnswer, refused: 'channel_unreadable' });
      return outcome.ok ? success(outcome.value.stream_id) : outcome;
    },
    members: async (streamId) => {
      const path = `/streams/${encodeURIComponent(String(streamId))}/members`;
      const outcome = await read({ path, schema: membersAnswer, refused: 'channel_unreadable' });
      return outcome.ok ? success(outcome.value.subscribers) : outcome;
    },
    users: async () => {
      const outcome = await read({
        path: '/users',
        schema: usersAnswer,
        refused: 'zulip_unreachable',
      });
      return outcome.ok ? success(outcome.value.members.map(userOf)) : outcome;
    },
  };
}
