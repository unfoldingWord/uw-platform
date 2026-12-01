import { refusal, success } from '../outbound/bounded.ts';
import type { ChatDirectory, DirectoryOutcome } from '../chat/directory.ts';
import type { ChatWorld, DirectoryFailure, DirectorySubject } from './chat-directory-contract.ts';

export function memoryChatDirectory(world: ChatWorld): DirectorySubject {
  let failure: DirectoryFailure | null = null;
  const run = async <T>(work: () => DirectoryOutcome<T>): Promise<DirectoryOutcome<T>> => {
    const next = failure;
    failure = null;
    return next === null ? work() : refusal('zulip_unreachable');
  };
  const directory: ChatDirectory = {
    streamId: (name) =>
      run(() => {
        const stream = world.streams.find((candidate) => candidate.name === name);
        return stream === undefined ? refusal('channel_unreadable') : success(stream.streamId);
      }),
    members: (streamId) =>
      run(() => {
        const stream = world.streams.find((candidate) => candidate.streamId === streamId);
        return stream === undefined ? refusal('channel_unreadable') : success([...stream.members]);
      }),
    users: () => run(() => success([...world.users])),
  };
  return {
    directory,
    failNext: (next) => {
      failure = next;
    },
  };
}
