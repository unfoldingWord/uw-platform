import { ledgerLabelSchema } from '@uw/contracts';
import { describe, expect, it } from 'vitest';
import { restatedFormats } from '../github/formats.ts';
import { ledgerInstructions } from './format.ts';

describe('PE-19 the ledger format is defined once in code and given to the step', () => {
  it('PE-19 names the page type, every label, every source and who confirms', () => {
    const text = ledgerInstructions().join('\n');
    expect(text).toContain('evidence_ledger');
    for (const label of ledgerLabelSchema.options) expect(text).toContain(`\`${label}\``);
    for (const source of ['page:<page id>', 'item:<item id>', 'requester']) {
      expect(text).toContain(source);
    }
    expect(text).toContain('confirmed_by');
    expect(restatedFormats(text)).toEqual([]);
  });
});
