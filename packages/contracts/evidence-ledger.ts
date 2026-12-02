import { z } from 'zod';
import { ledgerLabelSchema } from './closed-sets.ts';
import { identitySchema } from './identity.ts';

const uuidText = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const recordSource = new RegExp(`^(page|item):(${uuidText})$`);
const requester = 'requester';
const humanIdentity = identitySchema.refine((value) => value.startsWith('human:'));

const ledgerSource = z
  .string()
  .max(60)
  .refine(
    (value) => value === requester || recordSource.test(value),
    'a page, an item or requester',
  );

const entryId = z
  .string()
  .max(60)
  .regex(/^[a-z0-9][a-z0-9-]*$/, 'an entry id is lowercase kebab-case');

const ledgerEntry = z
  .strictObject({
    id: entryId,
    statement: z.string().min(1).max(2000),
    label: ledgerLabelSchema,
    source: ledgerSource,
    confirmed_by: humanIdentity.nullable().default(null),
    as_of: z.iso.date(),
  })
  .refine(
    (entry) => entry.label === 'confirmed' || entry.confirmed_by === null,
    'only a confirmed entry names a confirmer',
  );

const distinctIds = (entries: readonly { readonly id: string }[]) =>
  new Set(entries.map((entry) => entry.id)).size === entries.length;

export const evidenceLedgerFrontmatterSchema = z.strictObject({
  subject: z
    .strictObject({
      item: z.uuid().nullable().default(null),
      page: z.uuid().nullable().default(null),
    })
    .refine((subject) => subject.item !== null || subject.page !== null, 'an item or a page'),
  entries: z.array(ledgerEntry).max(200).refine(distinctIds, 'each entry id once'),
});

export type EvidenceLedgerFrontmatter = z.infer<typeof evidenceLedgerFrontmatterSchema>;
export type LedgerEntry = EvidenceLedgerFrontmatter['entries'][number];

export type CitedRecord =
  | { readonly kind: 'page' | 'item'; readonly id: string }
  | { readonly kind: 'requester'; readonly id: null };

export function citedRecord(source: string): CitedRecord {
  const match = recordSource.exec(source);
  const id = match?.[2];
  if (id === undefined) return { kind: 'requester', id: null };
  return { kind: match?.[1] === 'item' ? 'item' : 'page', id };
}
