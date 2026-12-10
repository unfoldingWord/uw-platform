import { z } from 'zod';
import {
  jdAreaSchema,
  outboxEntrySchema,
  replicaHoldSchema,
  syncCategorySchema,
  syncCollectionPropertySchema,
  syncCollectionSchema,
  syncPageCommentSchema,
  syncPageSchema,
  syncPersonSchema,
  syncTaskCommentSchema,
  syncTaskSchema,
  type JdArea,
  type OutboxEntry,
  type SyncCategory,
  type SyncCollection,
  type SyncCollectionProperty,
  type SyncPage,
  type SyncPageComment,
  type SyncPerson,
  type SyncTable,
  type SyncTask,
  type SyncTaskComment,
} from '@uw/contracts';

export type RowsByTable = {
  pages: SyncPage;
  tasks: SyncTask;
  task_comments: SyncTaskComment;
  page_comments: SyncPageComment;
  collections: SyncCollection;
  collection_properties: SyncCollectionProperty;
  jd_categories: SyncCategory;
  people: SyncPerson;
};

export type RowOf<T extends SyncTable> = RowsByTable[T];
export type AnyRow = RowsByTable[SyncTable];

type IndexTables = {
  pages_by_area: 'pages';
  pages_by_collection: 'pages';
  tasks_by_area: 'tasks';
  task_comments_by_task: 'task_comments';
  page_comments_by_page: 'page_comments';
};

export type RowIndex = keyof IndexTables;
export type IndexedRow<I extends RowIndex> = RowOf<IndexTables[I]>;

export const rowIndexes: ReadonlyMap<RowIndex, { table: SyncTable; field: string }> = new Map([
  ['pages_by_area', { table: 'pages', field: 'jdArea' }],
  ['pages_by_collection', { table: 'pages', field: 'collectionId' }],
  ['tasks_by_area', { table: 'tasks', field: 'jdArea' }],
  ['task_comments_by_task', { table: 'task_comments', field: 'taskId' }],
  ['page_comments_by_page', { table: 'page_comments', field: 'pageId' }],
]);

const rowSchemas: ReadonlyMap<SyncTable, z.ZodType<AnyRow>> = new Map<SyncTable, z.ZodType<AnyRow>>(
  [
    ['pages', syncPageSchema],
    ['tasks', syncTaskSchema],
    ['task_comments', syncTaskCommentSchema],
    ['page_comments', syncPageCommentSchema],
    ['collections', syncCollectionSchema],
    ['collection_properties', syncCollectionPropertySchema],
    ['jd_categories', syncCategorySchema],
    ['people', syncPersonSchema],
  ],
);

export function parseRow<T extends SyncTable>(table: T, value: unknown): RowOf<T> {
  const schema = rowSchemas.get(table);
  if (schema === undefined) throw new TypeError(`no row schema for ${table}`);
  return schema.parse(value) as RowOf<T>;
}

export function rowKeyOf(row: AnyRow): string {
  return 'code' in row ? row.code : row.id;
}

export function fieldOf(row: AnyRow, field: string): unknown {
  return new Map<string, unknown>(Object.entries(row)).get(field);
}

export const replicaMetaSchema = z.strictObject({
  replicaId: z.uuid().nullable(),
  cursor: z.string().min(1).nullable(),
  person: z.strictObject({ id: z.uuid(), name: z.string() }).nullable(),
  held: z.array(jdAreaSchema).max(50),
  lastSyncedAt: z.iso.datetime().nullable(),
  maxOfflineDays: z.number().int().min(1).max(90),
  cacheDays: z.number().int().min(1).max(90),
  signedOut: z.boolean(),
  revoked: z.boolean().default(false),
  checkOwner: z.boolean().default(false),
  holds: z.array(replicaHoldSchema).max(2).default([]),
  partial: z.boolean().default(false),
});

export type ReplicaMeta = z.infer<typeof replicaMetaSchema>;

export const emptyMeta: ReplicaMeta = {
  replicaId: null,
  cursor: null,
  person: null,
  held: [],
  lastSyncedAt: null,
  maxOfflineDays: 30,
  cacheDays: 7,
  signedOut: false,
  revoked: false,
  checkOwner: false,
  holds: [],
  partial: false,
};

export const ownerSchema = z.uuid();

export const retentionSchema = z.strictObject({
  lastSyncedAt: z.iso.datetime(),
  maxOfflineDays: replicaMetaSchema.shape.maxOfflineDays,
});

export type Retention = z.infer<typeof retentionSchema>;

export function retentionOf(meta: ReplicaMeta): Retention | null {
  const { lastSyncedAt, maxOfflineDays } = meta;
  return lastSyncedAt === null ? null : { lastSyncedAt, maxOfflineDays };
}

export function parseOutboxEntry(value: unknown): OutboxEntry {
  return outboxEntrySchema.parse(value);
}

export function byRecordedAt(left: OutboxEntry, right: OutboxEntry): number {
  return left.recordedAt === right.recordedAt
    ? left.id.localeCompare(right.id)
    : left.recordedAt.localeCompare(right.recordedAt);
}

export interface ReplicaStore {
  getMeta(): Promise<ReplicaMeta | null>;
  putMeta(meta: ReplicaMeta): Promise<void>;
  putRows<T extends SyncTable>(table: T, rows: readonly RowOf<T>[]): Promise<void>;
  deleteRows(table: SyncTable, keys: readonly string[]): Promise<void>;
  getRow<T extends SyncTable>(table: T, key: string): Promise<RowOf<T> | null>;
  listRows<T extends SyncTable>(table: T): Promise<RowOf<T>[]>;
  listByIndex<I extends RowIndex>(index: I, value: string): Promise<IndexedRow<I>[]>;
  purgeAreas(areas: readonly JdArea[]): Promise<void>;
  putOutbox(entry: OutboxEntry): Promise<void>;
  getOutbox(id: string): Promise<OutboxEntry | null>;
  listOutbox(): Promise<OutboxEntry[]>;
  deleteOutbox(id: string): Promise<void>;
  getOwner(): Promise<string | null>;
  putOwner(personId: string): Promise<void>;
  getRetention(): Promise<Retention | null>;
  erase(): Promise<void>;
  eraseRowsKeepOutbox(): Promise<void>;
}
