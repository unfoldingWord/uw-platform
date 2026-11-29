import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { personActing, personIdOf } from '../../measures/authority.ts';

type Watched = { readonly watchedBy: string; readonly jdArea: string };
type Created = { readonly createdBy: string; readonly jdArea: string };

async function writerActing(
  db: Executor,
  identity: string,
  area: string,
  at: Date,
): Promise<Principal | null> {
  const personId = personIdOf(identity);
  if (personId === null) return null;
  const actor = await personActing(db, personId, at);
  if (actor === null) return null;
  return can(actor, 'write', { kind: 'area', area }, at) ? actor : null;
}

export function watcherActing(db: Executor, source: Watched, at: Date): Promise<Principal | null> {
  return writerActing(db, source.watchedBy, source.jdArea, at);
}

export async function meetingActing(
  db: Executor,
  meeting: Created,
  watcher: Watched | null,
  at: Date,
): Promise<Principal | null> {
  const creator = await writerActing(db, meeting.createdBy, meeting.jdArea, at);
  if (creator !== null || watcher === null) return creator;
  return writerActing(db, watcher.watchedBy, meeting.jdArea, at);
}
