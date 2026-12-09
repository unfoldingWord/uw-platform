import { sql } from 'drizzle-orm';
import { bigserial, check, customType, index, integer, text, uuid } from 'drizzle-orm/pg-core';
import { replicaPlatformSchema, syncTableSchema } from '@uw/contracts';
import { IDENTITY_PATTERN, JD_AREA_PATTERN, matches, oneOf, subsetOf } from './checks.ts';
import { instant } from './columns.ts';
import { declareTable } from './declarations.ts';
import { people } from './schema-people.ts';

const everyArea = Array.from({ length: 10 }, (_, decade) => `${decade}0-${decade}9`);

const xid8 = customType<{ data: string; driverData: string }>({
  dataType: () => 'xid8',
  fromDriver: (value) => String(value),
});

export const replicas = declareTable(
  'replicas',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    personId: uuid('person_id')
      .notNull()
      .references(() => people.id),
    platform: text('platform').notNull(),
    label: text('label').notNull(),
    areas: text('areas')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    maxOfflineDays: integer('max_offline_days').notNull().default(30),
    createdAt: instant('created_at').notNull().defaultNow(),
    lastPulledAt: instant('last_pulled_at'),
    sealedAt: instant('sealed_at'),
    revokedAt: instant('revoked_at'),
    revokedBy: text('revoked_by'),
    accessDigest: text('access_digest'),
  },
  { classification: 'restricted', offlineEligibility: 'never' },
  (t) => [
    index('replicas_person').on(t.personId),
    check('replicas_platform_known', oneOf(t.platform, replicaPlatformSchema.options)),
    check('replicas_label_bounded', sql`length(btrim(${t.label})) BETWEEN 1 AND 80`),
    check('replicas_areas_known', subsetOf(t.areas, everyArea)),
    check('replicas_offline_days_bounded', sql`${t.maxOfflineDays} BETWEEN 1 AND 90`),
    check('replicas_revoked_together', sql`(${t.revokedAt} IS NULL) = (${t.revokedBy} IS NULL)`),
    check(
      'replicas_revoked_by_is_identity',
      sql`${t.revokedBy} IS NULL OR ${matches(t.revokedBy, IDENTITY_PATTERN)}`,
    ),
  ],
);

export const syncChanges = declareTable(
  'sync_changes',
  {
    seq: bigserial('seq', { mode: 'bigint' }).primaryKey(),
    tx: xid8('tx')
      .notNull()
      .default(sql`pg_current_xact_id()`),
    tableName: text('table_name').notNull(),
    rowKey: text('row_key').notNull(),
    jdArea: text('jd_area'),
    changedAt: instant('changed_at').notNull().defaultNow(),
  },
  { classification: 'internal', offlineEligibility: 'never' },
  (t) => [
    index('sync_changes_tx_seq').on(t.tx, t.seq),
    check('sync_changes_table_known', oneOf(t.tableName, syncTableSchema.options)),
    check(
      'sync_changes_area_form',
      sql`${t.jdArea} IS NULL OR ${matches(t.jdArea, JD_AREA_PATTERN)}`,
    ),
  ],
);
