import { z } from 'zod';
import { CONTRACT_VERSION, outboxEntrySchema } from '@uw/contracts';
import { replicaMetaSchema } from '@uw/sync-client/store';

const LAYOUT = 1;

function shapeOf(schema: z.ZodType): string {
  return JSON.stringify(z.toJSONSchema(schema, { unrepresentable: 'any', io: 'input' }));
}

function fingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let at = 0; at < text.length; at += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(at), 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

export function localSchemaVersionOf(meta: z.ZodType, outbox: z.ZodType): string {
  return `${LAYOUT}/${CONTRACT_VERSION}/${fingerprint(shapeOf(meta) + shapeOf(outbox))}`;
}

export const localSchemaVersion = localSchemaVersionOf(replicaMetaSchema, outboxEntrySchema);
