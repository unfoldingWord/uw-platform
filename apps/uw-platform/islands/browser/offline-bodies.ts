import { z } from 'zod';
import { areaOfCategory, jdCategorySchema, type OutboxBase } from '@uw/contracts';
import type { ReplicaStore } from '@uw/sync-client/store';
import { OFFLINE_TASK_FIELDS } from '../worker/offline-eligible.ts';

export type Fields = ReadonlyMap<string, string>;
export type Body = Readonly<Record<string, unknown>>;
type Build = (fields: Fields, store: ReplicaStore, uuid: () => string) => Promise<Body[] | null>;

const SLUG_LIMIT = 120;

const pageSeenSchema = z.strictObject({
  version: z.number().int().min(1),
  title: z.string(),
  bodyMd: z.string(),
});
const taskSeenSchema = z.record(z.string(), z.json());

function seenOf<T>(fields: Fields, schema: z.ZodType<T>): T | null {
  try {
    const parsed = schema.safeParse(JSON.parse(fields.get('base') ?? ''));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function pageSeen(fields: Fields): Extract<OutboxBase, { kind: 'page_edit' }> | null {
  const seen = seenOf(fields, pageSeenSchema);
  const pageId = fields.get('pageId') ?? '';
  return seen === null ? null : { kind: 'page_edit', pageId, ...seen };
}

export function slugOf(title: string): string {
  const plain = title.normalize('NFKD').replace(/[̀-ͯ]/g, '');
  const dashed = plain
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, SLUG_LIMIT)
    .replace(/^-+|-+$/g, '');
  return dashed === '' ? 'page' : dashed;
}

const text = (fields: Fields, name: string): string => fields.get(name) ?? '';

async function updatePage(fields: Fields, store: ReplicaStore, uuid: () => string) {
  const seen = pageSeen(fields);
  const row = await store.getRow('pages', text(fields, 'pageId'));
  if (row === null || seen === null) return null;
  return [
    {
      command: 'update_page',
      requestId: uuid(),
      pageId: row.id,
      expectedVersion: seen.version,
      slug: row.slug,
      title: text(fields, 'title'),
      parentId: row.parentId,
      frontmatter: row.frontmatter,
      bodyMd: text(fields, 'bodyMd'),
      status: row.status,
    },
  ];
}

async function createPage(fields: Fields, _store: ReplicaStore, uuid: () => string) {
  const category = jdCategorySchema.safeParse(text(fields, 'category'));
  if (!category.success) return null;
  const type = text(fields, 'type');
  return [
    {
      command: 'create_page',
      requestId: uuid(),
      pageId: uuid(),
      type,
      jdArea: areaOfCategory(category.data),
      slug: slugOf(text(fields, 'title')),
      title: text(fields, 'title'),
      parentId: null,
      frontmatter: type === 'knowledge' ? { jd_category: category.data } : {},
      bodyMd: text(fields, 'bodyMd'),
      status: 'draft',
    },
  ];
}

async function commentPage(fields: Fields, _store: ReplicaStore, uuid: () => string) {
  const bodyMd = text(fields, 'bodyMd');
  const pageId = text(fields, 'pageId');
  return [
    { command: 'comment_page', requestId: uuid(), commentId: uuid(), pageId, bodyMd, quote: null },
  ];
}

async function commentTask(fields: Fields, _store: ReplicaStore, uuid: () => string) {
  const bodyMd = text(fields, 'bodyMd');
  const taskId = text(fields, 'taskId');
  return [{ command: 'comment_task', requestId: uuid(), commentId: uuid(), taskId, bodyMd }];
}

async function createRow(fields: Fields, _store: ReplicaStore, uuid: () => string) {
  const description = text(fields, 'description');
  return [
    {
      command: 'create_row',
      requestId: uuid(),
      collection: 'tasks',
      rowId: uuid(),
      jdArea: text(fields, 'jdArea'),
      title: text(fields, 'title'),
      values: description.trim() === '' ? {} : { description },
      template: null,
    },
  ];
}

function formValue(fields: Fields, property: string): string | null {
  const value = fields.get(property);
  if (value === undefined) return null;
  return property === 'due' && value === '' ? null : value;
}

function storedValue(seen: unknown, property: string): unknown {
  if (seen !== undefined && seen !== null) return seen;
  return property === 'due' ? null : '';
}

async function setProperties(fields: Fields, store: ReplicaStore, uuid: () => string) {
  const row = await store.getRow('tasks', text(fields, 'rowId'));
  const seen = new Map(Object.entries(seenOf(fields, taskSeenSchema) ?? {}));
  const shown = OFFLINE_TASK_FIELDS.filter((property) => fields.has(property));
  if (row === null || shown.some((property) => !seen.has(property))) return null;
  const changed = shown.filter(
    (property) => formValue(fields, property) !== storedValue(seen.get(property), property),
  );
  return changed.map((property) => ({
    command: 'set_property',
    requestId: uuid(),
    collection: 'tasks',
    rowId: row.id,
    property,
    value: formValue(fields, property),
    expectedValue: seen.get(property) ?? null,
  }));
}

const builders: ReadonlyMap<string, Build> = new Map<string, Build>([
  ['update_page', updatePage],
  ['create_page', createPage],
  ['comment_page', commentPage],
  ['comment_task', commentTask],
  ['create_row', createRow],
  ['set_property', setProperties],
]);

export function offlineBodies(
  command: string,
  fields: Fields,
  store: ReplicaStore,
  uuid: () => string,
): Promise<Body[] | null> {
  const build = builders.get(command);
  return build === undefined ? Promise.resolve(null) : build(fields, store, uuid);
}
