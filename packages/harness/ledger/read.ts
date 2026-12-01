import type { Principal } from '@uw/contracts';
import { allowed } from '../access.ts';
import type { PageFacts, StoreTransaction } from '../ports.ts';
import type { LedgerContext } from '../validators/context.ts';
import { citedRecords } from './reconcile.ts';

export type LedgerReader = { readonly actor: Principal; readonly at: Date };

async function presentItems(tx: StoreTransaction, ids: readonly string[]): Promise<Set<string>> {
  const present = new Set<string>();
  for (const id of ids) {
    if ((await tx.harnessItems.read.byId(id)) !== null) present.add(id);
  }
  return present;
}

export async function readLedger(
  tx: StoreTransaction,
  itemId: string,
  reader: LedgerReader,
): Promise<LedgerContext> {
  const readable = (page: PageFacts) => allowed(reader.actor, 'read', page, reader.at);
  const page = await tx.pages.read.ledgerFor(itemId);
  if (page === null) return { page, pages: new Map(), items: new Set(), readable };
  const cited = citedRecords(page.frontmatter);
  const facts = await tx.pages.read.facts(cited.pages);
  const pages = new Map(facts.map((fact) => [fact.id, fact]));
  return { page, pages, items: await presentItems(tx, cited.items), readable };
}
