import { z } from 'zod';

const instant = z.iso.datetime();

export const outboxEndpointSchema = z.enum(['/api/pages/commands', '/api/collections/commands']);

export const outboxStateSchema = z.enum(['waiting', 'sending', 'held', 'sent', 'discarded']);

export const outboxBaseSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('page_edit'),
    pageId: z.uuid(),
    version: z.number().int().min(1),
    title: z.string(),
    bodyMd: z.string(),
  }),
  z.strictObject({
    kind: z.literal('task_property'),
    taskId: z.uuid(),
    property: z.string().min(1).max(48),
    value: z.json(),
  }),
  z.strictObject({ kind: z.literal('none') }),
]);

const theirsSchema = z.union([
  z.strictObject({ version: z.number().int().min(1), title: z.string(), bodyMd: z.string() }),
  z.strictObject({ value: z.json() }),
]);

const heldSchema = z.strictObject({
  reason: z.string().min(1).max(200),
  theirs: theirsSchema.optional(),
  proposal: z.string().optional(),
});

function namesItsRequestId(entry: { id: string; body: Record<string, unknown> }): boolean {
  return new Map(Object.entries(entry.body)).get('requestId') === entry.id;
}

export const outboxEntrySchema = z
  .strictObject({
    id: z.uuid(),
    endpoint: outboxEndpointSchema,
    command: z.string().regex(/^[a-z][a-z_]{0,63}$/, 'a command name'),
    body: z.record(z.string(), z.json()),
    base: outboxBaseSchema,
    recordedAt: instant,
    state: outboxStateSchema,
    held: heldSchema.nullable(),
    attempted: z.boolean().optional(),
    after: z.uuid().optional(),
  })
  .refine(namesItsRequestId, 'the body names the entry id as its requestId');

export type OutboxEndpoint = z.infer<typeof outboxEndpointSchema>;
export type OutboxState = z.infer<typeof outboxStateSchema>;
export type OutboxBase = z.infer<typeof outboxBaseSchema>;
export type OutboxHeld = z.infer<typeof heldSchema>;
export type OutboxEntry = z.infer<typeof outboxEntrySchema>;
