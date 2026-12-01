import { describe, expect, it } from 'vitest';
import type { Store } from '../ports.ts';
import type { SeededPage } from './store-gateways.ts';
import { uid } from './store-gateway-fixtures.ts';

type LedgersSubject = () => {
  readonly store: Store;
  seedPage(page: SeededPage): Promise<void>;
};

const base = 0xa900;

function ledgerOf(n: number, item: string | null, page: Partial<SeededPage> = {}): SeededPage {
  return {
    id: uid(base + n),
    type: 'evidence_ledger',
    status: 'draft',
    jdArea: '80-89',
    title: `Ledger ${n}`,
    bodyMd: '',
    slug: `gateway-ledger-${n}`,
    ...page,
    frontmatter: { subject: { item, page: null }, entries: [] },
  };
}

export function describeStoreLedgers(adapter: string, subject: LedgersSubject): void {
  describe(`PE-19 store ledger read on ${adapter}`, () => {
    it('ledgerFor answers the live evidence ledger whose subject is the item, else null', async () => {
      const item = uid(base + 0x80);
      const other = uid(base + 0x81);
      const retired = ledgerOf(1, item, { status: 'retired' });
      const live = ledgerOf(2, item);
      const elsewhere = ledgerOf(3, other, { type: 'learning' });
      for (const page of [retired, live, elsewhere]) await subject().seedPage(page);
      const read = await subject().store.transaction(async (tx) => [
        await tx.pages.read.ledgerFor(item),
        await tx.pages.read.ledgerFor(other),
        await tx.pages.read.ledgerFor(uid(base + 0x82)),
      ]);
      expect(read.map((page) => page?.id ?? null)).toEqual([live.id, null, null]);
      expect(read[0]).toMatchObject({ type: 'evidence_ledger', status: 'draft' });
    });
  });
}
