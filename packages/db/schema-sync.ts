import { sql } from 'drizzle-orm';
import {
  bigserial,
  check,
  customType,
  index,
  integer,
  jsonb,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { holdAreaSchema, replicaPlatformSchema, syncTableSchema } from '@uw/contracts';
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

export const replicaHoldStatuses = [
  'requested',
  'granted',
  'declined',
  'revoked',
  'expired',
] as const;

export const replicaHoldActions = [
  'request',
  'grant',
  'decline',
  'revoke',
  'expire',
  'serve',
] as const;

export const replicaHolds = declareTable(
  'replica_holds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    replicaId: uuid('replica_id')
      .notNull()
      .references(() => replicas.id, { onDelete: 'cascade' }),
    personId: uuid('person_id')
      .notNull()
      .references(() => people.id),
    jdArea: text('jd_area').notNull(),
    reason: text('reason').notNull(),
    status: text('status').notNull(),
    requestedAt: instant('requested_at').notNull().defaultNow(),
    decidedBy: text('decided_by'),
    decidedAt: instant('decided_at'),
    expiresAt: instant('expires_at'),
    revokedAt: instant('revoked_at'),
    revokedBy: text('revoked_by'),
  },
  { classification: 'restricted', offlineEligibility: 'never' },
  (t) => [
    index('replica_holds_replica').on(t.replicaId),
    uniqueIndex('replica_holds_one_open')
      .on(t.replicaId, t.jdArea)
      .where(sql`${t.status} IN ('requested', 'granted')`),
    check('replica_holds_area_sensitive', oneOf(t.jdArea, holdAreaSchema.options)),
    check('replica_holds_reason_bounded', sql`length(btrim(${t.reason})) BETWEEN 1 AND 280`),
    check('replica_holds_status_known', oneOf(t.status, replicaHoldStatuses)),
    check(
      'replica_holds_decided_together',
      sql`(${t.decidedAt} IS NULL) = (${t.decidedBy} IS NULL)`,
    ),
    check(
      'replica_holds_granted_ends',
      sql`${t.status} NOT IN ('granted', 'expired') OR (${t.expiresAt} IS NOT NULL
        AND ${t.decidedAt} IS NOT NULL AND ${t.expiresAt} > ${t.decidedAt}
        AND ${t.expiresAt} <= ${t.decidedAt} + interval '90 days')`,
    ),
    check(
      'replica_holds_revoked_together',
      sql`(${t.status} = 'revoked') = (${t.revokedAt} IS NOT NULL AND ${t.revokedBy} IS NOT NULL)`,
    ),
    check(
      'replica_holds_identities',
      sql`(${t.decidedBy} IS NULL OR ${matches(t.decidedBy, IDENTITY_PATTERN)})
        AND (${t.revokedBy} IS NULL OR ${matches(t.revokedBy, IDENTITY_PATTERN)})`,
    ),
  ],
);

export const replicaHoldAudit = declareTable(
  'replica_hold_audit',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    at: instant('at').notNull().defaultNow(),
    actor: text('actor').notNull(),
    action: text('action').notNull(),
    holdId: uuid('hold_id').notNull(),
    replicaId: uuid('replica_id').notNull(),
    personId: uuid('person_id').notNull(),
    jdArea: text('jd_area').notNull(),
    rows: integer('rows'),
    detail: jsonb('detail'),
  },
  { classification: 'restricted', offlineEligibility: 'never' },
  (t) => [
    index('replica_hold_audit_hold').on(t.holdId),
    check('replica_hold_audit_action_known', oneOf(t.action, replicaHoldActions)),
    check('replica_hold_audit_actor_is_identity', matches(t.actor, IDENTITY_PATTERN)),
    check('replica_hold_audit_area_sensitive', oneOf(t.jdArea, holdAreaSchema.options)),
  ],
);
