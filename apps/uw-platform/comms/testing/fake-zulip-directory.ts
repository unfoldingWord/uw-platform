import type { Timers } from '../../timers.ts';
import { recordingFetch, zulipSite, type RecordingFetch } from '../../notify/testing.ts';
import type { ChatWorld, DirectoryFailure } from './chat-directory-contract.ts';
import { stallTimers } from './stall-timers.ts';

export type FakeZulipDirectory = RecordingFetch & {
  readonly timers: Timers;
  failNext(failure: DirectoryFailure): void;
};

function error(msg: string, status = 400): Response {
  return Response.json({ result: 'error', msg, code: 'BAD_REQUEST' }, { status });
}

function answerFor(world: ChatWorld, url: URL): Response {
  if (url.pathname === '/api/v1/get_stream_id') {
    const stream = world.streams.find(
      (candidate) => candidate.name === url.searchParams.get('stream'),
    );
    return stream === undefined
      ? error("Invalid channel name '99-99 Private'")
      : Response.json({ result: 'success', msg: '', stream_id: stream.streamId });
  }
  const members = /^\/api\/v1\/streams\/(\d+)\/members$/.exec(url.pathname);
  if (members !== null) {
    const stream = world.streams.find((candidate) => candidate.streamId === Number(members[1]));
    return stream === undefined
      ? error('Invalid channel ID')
      : Response.json({ result: 'success', msg: '', subscribers: stream.members });
  }
  if (url.pathname === '/api/v1/users') {
    const users = world.users.map((user) => ({
      user_id: user.userId,
      email: `user${user.userId}@chat.example.org`,
      delivery_email: user.email,
      full_name: user.fullName,
      is_active: user.active,
      is_bot: user.bot,
      role: 400,
    }));
    return Response.json({ result: 'success', msg: '', members: users });
  }
  return error('Not found', 404);
}

function failed(failure: DirectoryFailure, fire: () => void): Promise<Response> {
  if (failure === 'unreachable') return Promise.reject(new TypeError('network connection lost'));
  if (failure === 'garbage') return Promise.resolve(new Response('not json'));
  fire();
  return new Promise<Response>(() => undefined);
}

export function fakeZulipDirectory(world: ChatWorld): FakeZulipDirectory {
  const stall = stallTimers();
  let failure: DirectoryFailure | null = null;
  const recorded = recordingFetch((href) => {
    const next = failure;
    failure = null;
    if (next !== null) return failed(next, stall.fire);
    const url = new URL(href);
    return url.origin === zulipSite ? answerFor(world, url) : error('Wrong site', 404);
  });
  return {
    ...recorded,
    timers: stall.timers,
    failNext: (next) => {
      failure = next;
    },
  };
}
