import type { Principal } from '@uw/contracts';
import { allowed } from '../access.ts';
import type { PageFacts, StoreTransaction } from '../ports.ts';
import type { LedgerContext } from '../validators/context.ts';
import { citedRecords, type ItemAccess } from './reconcile.ts';

export type LedgerReader = { readonly actor: Principal; readonly at: Date };

async function itemAccessOf(
  tx: StoreTransaction,
  id: string,
  reader: LedgerReader,
): Promise<ItemAccess | null> {
  const item = await tx.harnessItems.read.byId(id);
  if (item === null) return null;
  const harness = await tx.harnesses.read.byId(item.harnessId);
  if (harness === null) return null;
  return allowed(reader.actor, 'read', harness, reader.at) ? 'readable' : 'unreadable';
}

async function citedItems(
  tx: StoreTransaction,
  ids: readonly string[],
  reader: LedgerReader,
): Promise<Map<string, ItemAccess>> {
  const access = new Map<string, ItemAccess>();
  for (const id of ids) {
    const found = await itemAccessOf(tx, id, reader);
    if (found !== null) access.set(id, found);
  }
  return access;
}

export async function readLedger(
  tx: StoreTransaction,
  itemId: string,
  reader: LedgerReader,
): Promise<LedgerContext> {
  const readable = (page: PageFacts) => allowed(reader.actor, 'read', page, reader.at);
  const page = await tx.pages.read.ledgerFor(itemId);
  if (page === null || !readable(page))
    return { page, pages: new Map(), items: new Map(), readable };
  const cited = citedRecords(page.frontmatter);
  const facts = await tx.pages.read.facts(cited.pages);
  const pages = new Map(facts.map((fact) => [fact.id, fact]));
  return { page, pages, items: await citedItems(tx, cited.items, reader), readable };
}
