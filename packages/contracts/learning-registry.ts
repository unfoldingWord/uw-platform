import type { ZodType } from 'zod';
import { ledgerHoldSchema, ledgerLabelSchema } from './closed-sets.ts';
import { evidenceLedgerFrontmatterSchema } from './evidence-ledger.ts';
import { reconfirmLearningCommandSchema, retireLearningCommandSchema } from './pages.ts';

export const learningSchemaRegistry: Record<string, ZodType> = {
  'ledger-label': ledgerLabelSchema,
  'ledger-hold': ledgerHoldSchema,
  'reconfirm-learning-command': reconfirmLearningCommandSchema,
  'retire-learning-command': retireLearningCommandSchema,
  'evidence-ledger-frontmatter': evidenceLedgerFrontmatterSchema,
};
