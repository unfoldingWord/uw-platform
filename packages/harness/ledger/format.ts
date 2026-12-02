import { ledgerLabelSchema } from '@uw/contracts';

const labels = ledgerLabelSchema.options.map((label) => `\`${label}\``).join(', ');

export function ledgerInstructions(): readonly string[] {
  return [
    'Keep one page of type `evidence_ledger` for the item, written with `write_page`.',
    'Its frontmatter is `subject` (`item`: the item id, `page`: a page id or null) and `entries`, a list.',
    'Each entry has `id` (lowercase kebab-case, once per ledger), `statement`, `label`, `source`, `confirmed_by` and `as_of` (the calendar date you learned it).',
    `\`label\` is one of ${labels}.`,
    '`source` is `page:<page id>` or `item:<item id>` for a record, or `requester` for what the person asking told you.',
    'An `observed` entry cites a page or an item you have read; nothing else is observed.',
    'Never write `confirmed`: only a person confirms an entry, on the page, and their identity goes in `confirmed_by`. Keep an entry a person confirmed exactly as it is.',
    'Write `unknown` for what you still need to ask. The item leaves its stage only when no entry is `unknown` and every cited record exists, is live and can be read.',
  ];
}
