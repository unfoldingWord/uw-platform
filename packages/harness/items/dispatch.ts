import { platformFrontmatterSchema, type Harness } from '@uw/contracts';
import { sameRepository } from '../github/identifiers.ts';
import { refused, type Refused } from '../outcome.ts';
import type { StoreTransaction } from '../ports.ts';

type DispatchTransaction = Pick<StoreTransaction, 'pages'>;
type DispatchHarness = Pick<Harness, 'jdArea' | 'repository'>;

type DispatchState = 'allowed' | 'not_allowed' | 'list_not_active' | 'no_repository';

export type Dispatch = {
  readonly repository: string | null;
  readonly state: DispatchState;
  readonly pageId: string | null;
};

type Listed = { readonly pageId: string | null; readonly allowed: readonly string[] | null };

async function dispatchList(tx: DispatchTransaction, jdArea: string): Promise<Listed> {
  const page = await tx.pages.read.platformFor(jdArea);
  if (page === null) return { pageId: null, allowed: null };
  if (page.type !== 'platform' || page.status !== 'active')
    return { pageId: page.id, allowed: null };
  const parsed = platformFrontmatterSchema.safeParse(page.frontmatter);
  return { pageId: page.id, allowed: parsed.success ? parsed.data.dispatch_allowed : null };
}

export async function dispatchOf(
  tx: DispatchTransaction,
  harness: DispatchHarness,
): Promise<Dispatch> {
  const { repository } = harness;
  if (repository === null) return { repository, state: 'no_repository', pageId: null };
  const { pageId, allowed } = await dispatchList(tx, harness.jdArea);
  if (allowed === null) {
    return { repository, state: pageId === null ? 'not_allowed' : 'list_not_active', pageId };
  }
  const listed = allowed.some((entry) => sameRepository(entry, repository));
  return { repository, state: listed ? 'allowed' : 'not_allowed', pageId };
}

export async function dispatchRefusal(
  tx: DispatchTransaction,
  harness: DispatchHarness,
): Promise<Refused | null> {
  const { repository } = harness;
  if (repository === null) return null;
  const { allowed } = await dispatchList(tx, harness.jdArea);
  if (allowed === null) return refused('dispatch_list_unavailable', { jdArea: harness.jdArea });
  if (allowed.some((entry) => sameRepository(entry, repository))) return null;
  return refused('repository_not_dispatchable', { repository });
}
