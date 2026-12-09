import { z } from 'zod';
import { jdAreaSchema, jdCategorySchema } from './areas.ts';
import { taskPrioritySchema, taskStatusSchema } from './closed-sets.ts';
import {
  collectionKeySchema,
  propertyKeySchema,
  propertyTypeSchema,
  rowSourceSchema,
} from './collections.ts';
import { identitySchema } from './identity.ts';
import { frontmatterSchema, pageStatusSchema, pageTypeSchema, slugSchema } from './pages.ts';
import { syncCursorTextSchema } from './sync-cursor.ts';
import { replicaHoldSchema } from './sync-holds.ts';

const instant = z.iso.datetime();
const offlineDays = z.number().int().min(1).max(90);
const areas = z.array(jdAreaSchema).max(50);
const protocol = z.number().int().min(1);

export const SYNC_PROTOCOL = 1;

export const replicaPlatformSchema = z.enum(['browser', 'desktop']);

export const syncTableSchema = z.enum([
  'pages',
  'tasks',
  'task_comments',
  'page_comments',
  'collections',
  'collection_properties',
  'jd_categories',
  'people',
]);

export const syncPageSchema = z.strictObject({
  id: z.uuid(),
  type: pageTypeSchema,
  jdArea: jdAreaSchema,
  slug: slugSchema,
  title: z.string(),
  parentId: z.uuid().nullable(),
  collectionId: z.uuid().nullable(),
  frontmatter: frontmatterSchema,
  bodyMd: z.string(),
  version: z.number().int().min(1),
  status: pageStatusSchema,
  updatedAt: instant,
});

export const syncTaskSchema = z.strictObject({
  id: z.uuid(),
  jdArea: jdAreaSchema,
  title: z.string(),
  pageId: z.uuid().nullable().optional(),
  due: z.iso.date().nullable().optional(),
  status: taskStatusSchema.optional(),
  assignees: z.array(z.uuid()).optional(),
  priority: taskPrioritySchema.optional(),
  tags: z.array(z.string()).optional(),
  description: z.string().optional(),
  createdAt: instant,
  updatedAt: instant.nullable(),
  completedAt: instant.nullable(),
});

export const syncTaskCommentSchema = z.strictObject({
  id: z.uuid(),
  taskId: z.uuid(),
  author: identitySchema,
  bodyMd: z.string(),
  createdAt: instant,
});

export const syncPageCommentSchema = z.strictObject({
  id: z.uuid(),
  pageId: z.uuid(),
  author: identitySchema,
  bodyMd: z.string(),
  quote: z.string().nullable(),
  createdAt: instant,
  resolvedAt: instant.nullable(),
});

export const syncCollectionSchema = z.strictObject({
  id: z.uuid(),
  key: collectionKeySchema,
  name: z.string(),
  jdArea: jdAreaSchema,
  rowSource: rowSourceSchema,
  pageType: pageTypeSchema.nullable(),
  description: z.string(),
});

export const syncCollectionPropertySchema = z.strictObject({
  id: z.uuid(),
  collectionId: z.uuid(),
  key: propertyKeySchema,
  name: z.string(),
  type: propertyTypeSchema,
  position: z.number().int(),
  definition: z.record(z.string(), z.json()),
});

export const syncCategorySchema = z.strictObject({
  code: jdCategorySchema,
  name: z.string(),
  updatedAt: instant,
});

export const syncPersonSchema = z.strictObject({ id: z.uuid(), name: z.string() });

export const syncRowsSchema = z.strictObject({
  pages: z.array(syncPageSchema).optional(),
  tasks: z.array(syncTaskSchema).optional(),
  task_comments: z.array(syncTaskCommentSchema).optional(),
  page_comments: z.array(syncPageCommentSchema).optional(),
  collections: z.array(syncCollectionSchema).optional(),
  collection_properties: z.array(syncCollectionPropertySchema).optional(),
  jd_categories: z.array(syncCategorySchema).optional(),
  people: z.array(syncPersonSchema).optional(),
});

export const registerReplicaRequestSchema = z.strictObject({
  protocol,
  platform: replicaPlatformSchema,
  label: z
    .string()
    .max(80)
    .refine((value) => value.trim().length > 0, 'a label is not blank'),
});

export const registerReplicaReplySchema = z.strictObject({
  status: z.literal('accepted'),
  protocol,
  replicaId: z.uuid(),
  cursor: syncCursorTextSchema,
  person: z.strictObject({ id: z.uuid(), name: z.string() }),
  maxOfflineDays: offlineDays,
  cacheDays: offlineDays,
});

export const syncPullRequestSchema = z.strictObject({
  protocol,
  replicaId: z.uuid(),
  cursor: syncCursorTextSchema,
  held: areas,
});

const pulledSchema = z.strictObject({
  status: z.literal('ok'),
  protocol,
  cursor: syncCursorTextSchema,
  areas,
  purge: areas,
  upserts: syncRowsSchema,
  deletes: z.array(z.strictObject({ table: syncTableSchema, key: z.string().min(1).max(64) })),
  more: z.boolean(),
  syncedAt: instant,
  maxOfflineDays: offlineDays,
  cacheDays: offlineDays,
  holds: z.array(replicaHoldSchema).max(2),
});

export const syncPullReplySchema = z.discriminatedUnion('status', [
  pulledSchema,
  z.strictObject({ status: z.literal('sealed'), protocol }),
  z.strictObject({ status: z.literal('revoked'), protocol }),
  z.strictObject({ status: z.literal('resync'), protocol, cursor: syncCursorTextSchema }),
]);

export const replicaListReplySchema = z.strictObject({
  replicas: z.array(
    z.strictObject({
      id: z.uuid(),
      platform: replicaPlatformSchema,
      label: z.string(),
      createdAt: instant,
      lastPulledAt: instant.nullable(),
      sealedAt: instant.nullable(),
      revokedAt: instant.nullable(),
      areas,
    }),
  ),
});

export const revokeReplicaCommandSchema = z.strictObject({
  command: z.literal('revoke_replica'),
  requestId: z.uuid(),
  replicaId: z.uuid(),
});

export const queuedOutcomeSchema = z.strictObject({
  status: z.literal('queued'),
  requestId: z.uuid(),
});

export type ReplicaPlatform = z.infer<typeof replicaPlatformSchema>;
export type SyncTable = z.infer<typeof syncTableSchema>;
export type SyncPage = z.infer<typeof syncPageSchema>;
export type SyncTask = z.infer<typeof syncTaskSchema>;
export type SyncTaskComment = z.infer<typeof syncTaskCommentSchema>;
export type SyncPageComment = z.infer<typeof syncPageCommentSchema>;
export type SyncCollection = z.infer<typeof syncCollectionSchema>;
export type SyncCollectionProperty = z.infer<typeof syncCollectionPropertySchema>;
export type SyncCategory = z.infer<typeof syncCategorySchema>;
export type SyncPerson = z.infer<typeof syncPersonSchema>;
export type SyncRows = z.infer<typeof syncRowsSchema>;
export type RegisterReplicaRequest = z.infer<typeof registerReplicaRequestSchema>;
export type RegisterReplicaReply = z.infer<typeof registerReplicaReplySchema>;
export type SyncPullRequest = z.infer<typeof syncPullRequestSchema>;
export type SyncPullReply = z.infer<typeof syncPullReplySchema>;
export type ReplicaListReply = z.infer<typeof replicaListReplySchema>;
export type RevokeReplicaCommand = z.infer<typeof revokeReplicaCommandSchema>;
export type QueuedOutcome = z.infer<typeof queuedOutcomeSchema>;
