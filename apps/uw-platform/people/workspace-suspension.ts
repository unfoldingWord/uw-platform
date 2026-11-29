import { and, eq } from 'drizzle-orm';
import type { Principal } from '@uw/core/principal';
import { advisoryLock, advisoryLocks } from '@uw/db/advisory-locks';
import type { Database, Transaction } from '@uw/db/client';
import { people, roleGrants } from '@uw/db/schema';
import { liveGrant } from '@uw/db/store';
import { changeStatus, lockPerson } from './directory.ts';

export type SuspensionOutcome = 'deactivated' | 'not_active' | 'last_org_admin';

export type SuspensionStamp = {
  readonly actor: Principal;
  readonly traceId: string;
  readonly at: Date;
};

async function activeOrgAdmins(tx: Transaction, at: Date): Promise<ReadonlySet<string>> {
  const rows = await tx
    .select({ personId: roleGrants.personId })
    .from(roleGrants)
    .innerJoin(people, eq(people.id, roleGrants.personId))
    .where(
      and(
        eq(roleGrants.role, 'admin'),
        eq(roleGrants.scopeKind, 'org'),
        eq(people.status, 'active'),
        liveGrant(at),
      ),
    );
  return new Set(rows.map((row) => row.personId));
}

async function deactivateIn(
  tx: Transaction,
  personId: string,
  stamp: SuspensionStamp,
): Promise<SuspensionOutcome> {
  await tx.execute(advisoryLock(advisoryLocks.grantCommands));
  const person = await lockPerson(tx, personId);
  if (person === null || person.status !== 'active') return 'not_active';
  const admins = await activeOrgAdmins(tx, stamp.at);
  if (admins.has(personId) && admins.size === 1) return 'last_org_admin';
  await changeStatus(tx, person, {
    actor: stamp.actor,
    action: 'workspace_suspended',
    traceId: stamp.traceId,
    at: stamp.at,
  });
  return 'deactivated';
}

export function deactivateSuspended(
  db: Database,
  personId: string,
  stamp: SuspensionStamp,
): Promise<SuspensionOutcome> {
  return db.transaction((tx) => deactivateIn(tx, personId, stamp));
}
