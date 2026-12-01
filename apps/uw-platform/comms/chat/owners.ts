import type { JdArea } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { createDrizzleGrants } from '@uw/db/store';
import { nameIndex, resolveTarget } from '../../people/name-resolution.ts';
import { personNames } from '../../people/directory.ts';

export async function ownerNamed(
  db: Database,
  area: JdArea,
  name: string | null,
  at: Date,
): Promise<string | null> {
  if (name === null) return null;
  const holders = await createDrizzleGrants(db).holders(area, at);
  const names = await personNames(
    db,
    holders.map((holder) => holder.personId),
  );
  const people = [...names.values()]
    .filter((person) => person.status === 'active')
    .map((person) => ({ id: person.personId, name: person.displayName }));
  const resolved = resolveTarget(nameIndex(people), { toPersonId: null, toText: name });
  return resolved.kind === 'resolved' ? resolved.person.id : null;
}
