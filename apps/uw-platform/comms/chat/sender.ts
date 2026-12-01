import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { personActing } from '../../measures/authority.ts';
import { personByEmail } from '../../people/directory.ts';

export type ChatSender = { readonly personId: string; readonly actor: Principal };

export async function senderActing(
  db: Executor,
  email: string,
  at: Date,
): Promise<ChatSender | null> {
  const person = await personByEmail(db, email);
  if (person === null) return null;
  const actor = await personActing(db, person.personId, at);
  return actor === null ? null : { personId: person.personId, actor };
}
