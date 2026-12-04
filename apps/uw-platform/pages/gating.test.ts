import { describe, expect, it } from 'vitest';
import { pageTypes } from '@uw/contracts';
import { gatingOf } from './gating.ts';

describe('AB-5 every page type is classified as gated or open', () => {
  it('classifies each member of pageTypes, so a new type fails until it is classified', () => {
    expect(pageTypes.map((type) => [type, gatingOf(type)])).toEqual([
      ['skill', 'gated'],
      ['learning', 'gated'],
      ['persona', 'gated'],
      ['product', 'open'],
      ['system_goal', 'open'],
      ['product_strategy', 'open'],
      ['data_sources', 'open'],
      ['issue', 'open'],
      ['platform', 'gated'],
      ['decision', 'gated'],
      ['knowledge', 'open'],
      ['entry', 'open'],
      ['profile', 'open'],
      ['policy', 'gated'],
      ['portfolio', 'open'],
      ['program', 'open'],
      ['project', 'open'],
      ['okr', 'open'],
      ['charter', 'gated'],
      ['resource', 'open'],
      ['measure', 'gated'],
      ['dashboard', 'gated'],
      ['impact_story', 'gated'],
      ['evidence_ledger', 'open'],
      ['meeting', 'open'],
      ['transcript', 'gated'],
      ['intake', 'open'],
      ['plan', 'open'],
    ]);
  });

  it('PO-1 gates policies and charters, so an agent only suggests one', () => {
    expect(gatingOf('policy')).toBe('gated');
    expect(gatingOf('charter')).toBe('gated');
  });

  it('PE-19 leaves the evidence ledger open, so an intake agent keeps it as the interview goes', () => {
    expect(gatingOf('evidence_ledger')).toBe('open');
  });
});
