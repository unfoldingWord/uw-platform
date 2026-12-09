import { areaOfCategory, jdCategorySchema } from '@uw/contracts';
import { taskValue } from '@uw/sync-client/conflict';
import type { ReplicaStore } from '@uw/sync-client/store';

export type Fields = ReadonlyMap<string, string>;
export type Body = Readonly<Record<string, unknown>>;
type Build = (fields: Fields, store: ReplicaStore, uuid: () => string) => Promise<Body[] | null>;

const SLUG_LIMIT = 120;
const TASK_FIELDS = ['title', 'status', 'due', 'description'] as const;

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
  const row = await store.getRow('pages', text(fields, 'pageId'));
  if (row === null) return null;
  return [
    {
      command: 'update_page',
      requestId: uuid(),
      pageId: row.id,
      expectedVersion: row.version,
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

function storedValue(current: unknown, property: string): unknown {
  if (current !== undefined && current !== null) return current;
  return property === 'due' ? null : '';
}

async function setProperties(fields: Fields, store: ReplicaStore, uuid: () => string) {
  const row = await store.getRow('tasks', text(fields, 'rowId'));
  if (row === null) return null;
  const changed = TASK_FIELDS.filter(
    (property) =>
      fields.has(property) &&
      formValue(fields, property) !== storedValue(taskValue(row, property), property),
  );
  return changed.map((property) => ({
    command: 'set_property',
    requestId: uuid(),
    collection: 'tasks',
    rowId: row.id,
    property,
    value: formValue(fields, property),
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
