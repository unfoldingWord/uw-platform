import type { raw } from 'hono/html';
import { z } from 'zod';

export type HtmlEscapedString = ReturnType<typeof raw>;

export const slotNames = [
  'typed',
  'comms',
  'policy',
  'review_sets',
  'suggestions',
  'today_cards',
  'panels',
  'task_origin',
] as const;

export const slotNameSchema = z.enum(slotNames);

export type SlotName = z.infer<typeof slotNameSchema>;

function isEscapedHtml(value: unknown): value is HtmlEscapedString {
  if (!(value instanceof String) && typeof value !== 'string') return false;
  return (value as { readonly isEscaped?: unknown }).isEscaped === true;
}

const markup = z.custom<HtmlEscapedString>(isEscapedHtml, 'Slot markup is escaped HTML');

export const slotSchema = z.discriminatedUnion('kind', [
  z.strictObject({ name: slotNameSchema, kind: z.literal('markup'), html: markup }),
  z.strictObject({ name: slotNameSchema, kind: z.literal('needs_connection') }),
  z.strictObject({ name: slotNameSchema, kind: z.literal('empty') }),
]);

export type Slot = z.infer<typeof slotSchema>;
