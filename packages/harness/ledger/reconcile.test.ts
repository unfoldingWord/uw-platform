import { newEventSchema, type HarnessEvent, type PageStatus } from '@uw/contracts';
import { describe, expect, it } from 'vitest';
import { replay } from '../items/fold.ts';
import type { PageFacts } from '../ports.ts';
import { runValidators, validatorRegistry } from '../validators/registry.ts';
import { citedRecords, reconcileLedger, type LedgerRecords } from './reconcile.ts';

const harnessId = '00000000-0000-4000-8000-0000000000a1';
const itemId = '00000000-0000-4000-8000-0000000000b1';
const pageA = '00000000-0000-4000-8000-0000000000c1';
const pageB = '00000000-0000-4000-8000-0000000000c2';
const pageC = '00000000-0000-4000-8000-0000000000c3';
const otherItem = '00000000-0000-4000-8000-0000000000b2';
const ledgerId = '00000000-0000-4000-8000-0000000000d1';
const person = 'human:00000000-0000-4000-8000-000000000001';

type Entry = { readonly id: string; readonly label: string; readonly source: string };

function entryOf({ id, label, source }: Entry) {
  const confirmed_by = label === 'confirmed' ? person : null;
  return { id, statement: `Statement ${id}`, label, source, confirmed_by, as_of: '2026-12-01' };
}

function factsOf(id: string, status: PageStatus, jdArea = '80-89'): PageFacts {
  return {
    id,
    type: 'knowledge',
    status,
    jdArea,
    title: id,
    bodyMd: '',
    frontmatter: {},
    version: 1,
  };
}

function ledgerOf(entries: readonly Entry[]): PageFacts {
  return {
    ...factsOf(ledgerId, 'draft'),
    type: 'evidence_ledger',
    frontmatter: { subject: { item: itemId, page: null }, entries: entries.map(entryOf) },
  };
}

function records(
  pages: readonly PageFacts[],
  items: readonly string[] = [],
  hiddenItems: readonly string[] = [],
): LedgerRecords {
  const access = [
    ...items.map((id) => [id, 'readable'] as const),
    ...hiddenItems.map((id) => [id, 'unreadable'] as const),
  ];
  return {
    pages: new Map(pages.map((page) => [page.id, page])),
    items: new Map(access),
    readable: (page) => page.jdArea === '80-89',
  };
}

function created(): HarnessEvent {
  return {
    ...newEventSchema.parse({
      eventId: '00000000-0000-4000-8000-000000000001',
      harnessId,
      itemId,
      name: 'item_created',
      at: '2026-12-01T09:00:00.000Z',
      actor: 'agent:intake',
      evidence: {
        stage: 'discover',
        title: 'New product page',
        pageId: null,
        priority: 0,
        due: null,
      },
      traceId: '00000000-0000-4000-8000-0000000000e1',
      requestId: null,
    }),
    position: 1,
  };
}

function settled(ledger: PageFacts | null, held: LedgerRecords): readonly string[] {
  const events = [created()];
  const item = replay(events);
  if (item === null) throw new Error('no item');
  const ledgerContext = { page: ledger, ...held };
  return runValidators(['evidence_settled'], {
    item,
    events,
    pages: new Map(),
    attaching: [],
    ledger: ledgerContext,
  });
}

const cited: readonly Entry[] = [
  { id: 'seen', label: 'observed', source: `page:${pageA}` },
  { id: 'gone', label: 'inferred', source: `page:${pageB}` },
  { id: 'old', label: 'observed', source: `page:${pageC}` },
  { id: 'task', label: 'assumed', source: `item:${otherItem}` },
  { id: 'said', label: 'confirmed', source: 'requester' },
];

describe('PE-19 reconciling a ledger against the records it cites', () => {
  it('PE-19 names the pages and items a ledger cites, each once', () => {
    const twice = [...cited, { id: 'again', label: 'observed', source: `page:${pageA}` }];
    const frontmatter = ledgerOf(twice).frontmatter;
    expect(citedRecords(frontmatter)).toEqual({ pages: [pageA, pageB, pageC], items: [otherItem] });
    expect(citedRecords({ entries: 'not a ledger' })).toEqual({ pages: [], items: [] });
  });

  it('PE-19 reports a cited page missing, retired or unreadable and a cited item missing', () => {
    const held = records([factsOf(pageA, 'active'), factsOf(pageC, 'retired')]);
    expect(reconcileLedger(ledgerOf(cited).frontmatter, held)).toEqual([
      { entry: 'gone', hold: 'cited_page_missing' },
      { entry: 'old', hold: 'cited_page_retired' },
      { entry: 'task', hold: 'cited_item_missing' },
    ]);
    const hidden = records([factsOf(pageA, 'active', '10-19')], [otherItem]);
    const one = [cited[0] as Entry];
    expect(reconcileLedger(ledgerOf(one).frontmatter, hidden)).toEqual([
      { entry: 'seen', hold: 'cited_page_unreadable' },
    ]);
  });

  it('PE-19 reports a cited item the reader may no longer read as cited_item_unreadable', () => {
    const held = records([factsOf(pageA, 'active')], [], [otherItem]);
    const task = cited.filter((entry) => entry.id === 'task' || entry.id === 'seen');
    expect(reconcileLedger(ledgerOf(task).frontmatter, held)).toEqual([
      { entry: 'task', hold: 'cited_item_unreadable' },
    ]);
  });

  it('PE-19 keeps a page and an item with the same id apart', () => {
    const shared = [{ id: 'task', label: 'observed', source: `item:${pageA}` }];
    const held = records([factsOf(pageA, 'active')]);
    expect(reconcileLedger(ledgerOf(shared).frontmatter, held)).toEqual([
      { entry: 'task', hold: 'cited_item_missing' },
    ]);
  });

  it('PE-19 reports nothing for a ledger whose citations all hold', () => {
    const held = records([factsOf(pageA, 'active'), factsOf(pageB, 'draft')], [otherItem]);
    const holding = cited.filter((entry) => entry.id !== 'old');
    expect(reconcileLedger(ledgerOf(holding).frontmatter, held)).toEqual([]);
  });
});

describe('PE-19 evidence_settled holds an item at exit until its ledger is settled', () => {
  it('PE-19 is registered as a validator a stage row picks by key', () => {
    expect(validatorRegistry.has('evidence_settled')).toBe(true);
  });

  it('PE-19 holds an item with no ledger, naming ledger_missing', () => {
    expect(settled(null, records([]))).toEqual(['evidence_settled: ledger_missing']);
  });

  it('PE-19 holds an item while any entry is unknown or any citation fails', () => {
    const open = [...cited.slice(0, 2), { id: 'when', label: 'unknown', source: 'requester' }];
    expect(settled(ledgerOf(open), records([factsOf(pageA, 'active')]))).toEqual([
      'evidence_settled: unknown_entry when',
      'evidence_settled: cited_page_missing gone',
    ]);
  });

  it('PE-19 holds an item whose ledger the submitter cannot read, naming no entry', () => {
    const hidden = { ...ledgerOf(cited), jdArea: '10-19' };
    expect(settled(hidden, records([factsOf(pageA, 'active')]))).toEqual([
      'evidence_settled: ledger_unreadable',
    ]);
  });

  it('PE-19 holds an item whose ledger has no entry, naming ledger_empty', () => {
    expect(settled(ledgerOf([]), records([]))).toEqual(['evidence_settled: ledger_empty']);
  });

  it('PE-19 lets an item go once no entry is unknown and every citation holds', () => {
    const held = records([factsOf(pageA, 'active'), factsOf(pageB, 'active')], [otherItem]);
    expect(settled(ledgerOf(cited.filter((e) => e.id !== 'old')), held)).toEqual([]);
  });

  it('PE-19 fails closed when the checks were given no ledger reading', () => {
    const events = [created()];
    const item = replay(events);
    if (item === null) throw new Error('no item');
    const context = { item, events, pages: new Map(), attaching: [] };
    expect(runValidators(['evidence_settled'], context)).toEqual([
      'evidence_settled: ledger_missing',
    ]);
  });
});
