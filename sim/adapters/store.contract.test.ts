import { afterAll } from 'vitest';
import { describeStoreContract } from '@uw/harness/port-contracts/store';
import { closeEmbeddedTemplate, createEmbeddedDatabase } from '@uw/db/embedded';
import { migrationTimestamps } from '@uw/db/journal';
import { pageVersionsOf, rewritePageOf, seedPage, snapshotPageOf } from '@uw/db/test-seed';
import { advisoryLocksHeld } from '@uw/db/store';
import { createSimStore } from './store.ts';

afterAll(closeEmbeddedTemplate);

describeStoreContract(
  'the embedded Postgres store',
  async () => {
    const database = await createEmbeddedDatabase();
    return {
      store: createSimStore(database),
      expectedMigrations: migrationTimestamps,
      seedPage: (page) => seedPage(database.db, page),
      pageVersions: (pageId) => pageVersionsOf(database.db, pageId),
      snapshotPage: (pageId) => snapshotPageOf(database.db, pageId),
      rewritePage: (pageId, change) => rewritePageOf(database.db, pageId, change),
      advisoryLocksHeld,
      close: () => database.close(),
    };
  },
  { concurrentConnections: false },
);
