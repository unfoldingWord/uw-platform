import type { PolicyLevel } from '@uw/contracts';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { chainOfTarget } from './policies.ts';
import { policyList } from './policy-reading.ts';

type Reader = { readonly actor: Principal; readonly at: Date };

export type Supersedable = {
  readonly id: string;
  readonly title: string;
  readonly level: PolicyLevel;
  readonly appliesTo: string | null;
};

export async function supersedablePolicies(
  db: Executor,
  reader: Reader,
): Promise<readonly Supersedable[]> {
  const listed = await policyList(db, reader);
  return listed
    .filter(({ page, reading }) => page.status === 'active' && reading.enforcement === 'default')
    .map(({ page, reading }) => ({
      id: page.id,
      title: page.title,
      level: reading.level,
      appliesTo: reading.appliesTo,
    }));
}

export async function mayBeSuperseded(
  db: Executor,
  reader: Reader,
  policyId: string,
  target: string | null,
): Promise<boolean> {
  const chain = await chainOfTarget(db, target);
  const above = chain.filter((link) => link.pageId !== target);
  if (above.length === 0) return false;
  const known = (await supersedablePolicies(db, reader)).find((policy) => policy.id === policyId);
  if (known === undefined) return false;
  return above.some((link) => link.pageId === known.appliesTo);
}
