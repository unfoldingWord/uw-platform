import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { CONTRACT_VERSION, outboxEntrySchema } from '@uw/contracts';
import { replicaMetaSchema } from '@uw/sync-client/store';
import { localSchemaVersion, localSchemaVersionOf } from './schema-version.ts';

describe('the local schema version', () => {
  it('names the contract version the app was built with', () => {
    expect(localSchemaVersion).toContain(CONTRACT_VERSION);
  });

  it('follows the shapes of the stored meta and outbox entries', () => {
    expect(localSchemaVersion).toBe(localSchemaVersionOf(replicaMetaSchema, outboxEntrySchema));
  });

  it('changes when the stored meta shape changes, even without a contract bump', () => {
    const wider = replicaMetaSchema.extend({ extra: z.string() });
    expect(localSchemaVersionOf(wider, outboxEntrySchema)).not.toBe(localSchemaVersion);
  });

  it('changes when the outbox entry shape changes, even without a contract bump', () => {
    const other = z.strictObject({ id: z.uuid() });
    expect(localSchemaVersionOf(replicaMetaSchema, other)).not.toBe(localSchemaVersion);
  });
});
