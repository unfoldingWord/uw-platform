import { describe, expect, it } from 'vitest';
import { evidenceLabelSchema, ledgerHoldSchema, ledgerLabelSchema } from './closed-sets.ts';
import { citedRecord, evidenceLedgerFrontmatterSchema } from './evidence-ledger.ts';
import { pageTypeDefinition } from './page-types.ts';

const item = '00000000-0000-4000-8000-00000000a001';
const page = '00000000-0000-4000-8000-00000000a002';
const person = 'human:00000000-0000-4000-8000-000000000001';

const entry = {
  id: 'audience',
  statement: 'The page is for translation teams',
  label: 'unknown',
  source: 'requester',
  confirmed_by: null,
  as_of: '2026-12-01',
};

function accepts(frontmatter: Record<string, unknown>): boolean {
  return evidenceLedgerFrontmatterSchema.safeParse(frontmatter).success;
}

describe('PE-19 an evidence ledger marks each entry with one of five labels', () => {
  it('PE-19 adds unknown to the ledger labels and leaves the learning labels at four', () => {
    expect(ledgerLabelSchema.options).toEqual([
      'observed',
      'confirmed',
      'inferred',
      'assumed',
      'unknown',
    ]);
    expect(evidenceLabelSchema.options).not.toContain('unknown');
  });

  it('PE-19 names why a ledger holds an item at exit, as a closed set', () => {
    expect(ledgerHoldSchema.options).toEqual([
      'ledger_missing',
      'unknown_entry',
      'cited_page_missing',
      'cited_page_retired',
      'cited_page_unreadable',
      'cited_item_missing',
      'cited_item_unreadable',
      'ledger_unreadable',
      'ledger_empty',
    ]);
  });

  it('PE-19 registers evidence_ledger as an internal page type that syncs offline', () => {
    expect(pageTypeDefinition('evidence_ledger')).toMatchObject({
      frontmatter: evidenceLedgerFrontmatterSchema,
      classification: 'internal',
      offlineEligibility: 'sync',
    });
  });
});

describe('PE-19 the evidence ledger frontmatter', () => {
  it('PE-19 takes a subject of an item, a page or both, and each entry id once', () => {
    expect(accepts({ subject: { item }, entries: [entry] })).toBe(true);
    expect(accepts({ subject: { page }, entries: [] })).toBe(true);
    expect(accepts({ subject: { item, page }, entries: [] })).toBe(true);
    expect(accepts({ subject: {}, entries: [] })).toBe(false);
    expect(accepts({ subject: { item }, entries: [entry, entry] })).toBe(false);
  });

  it('PE-19 cites a page, an item or the requester, and nothing else', () => {
    const cite = (source: string) =>
      accepts({ subject: { item }, entries: [{ ...entry, label: 'observed', source }] });
    expect(cite(`page:${page}`)).toBe(true);
    expect(cite(`item:${item}`)).toBe(true);
    expect(cite('requester')).toBe(true);
    expect(cite('https://example.org')).toBe(false);
    expect(cite(`page:${page.toUpperCase()}`)).toBe(false);
  });

  it('PE-19 names a person as confirmer, and a confirmer only on a confirmed entry', () => {
    const confirmed = { ...entry, label: 'confirmed', confirmed_by: person };
    expect(accepts({ subject: { item }, entries: [confirmed] })).toBe(true);
    const byAgent = { ...confirmed, confirmed_by: 'agent:intake' };
    expect(accepts({ subject: { item }, entries: [byAgent] })).toBe(false);
    const onInferred = { ...entry, label: 'inferred', confirmed_by: person };
    expect(accepts({ subject: { item }, entries: [onInferred] })).toBe(false);
    const unnamed = { ...entry, label: 'confirmed' };
    expect(accepts({ subject: { item }, entries: [unnamed] })).toBe(true);
  });

  it('PE-19 reads a cited source as the record it names', () => {
    expect(citedRecord(`page:${page}`)).toEqual({ kind: 'page', id: page });
    expect(citedRecord(`item:${item}`)).toEqual({ kind: 'item', id: item });
    expect(citedRecord('requester')).toEqual({ kind: 'requester', id: null });
  });
});
