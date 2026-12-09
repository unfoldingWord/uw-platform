import {
  isCollectionPageType,
  pageTypeRegistry,
  type JdArea,
  type PageTypeDefinition,
} from '@uw/contracts';
import { taskValue } from '@uw/sync-client/conflict';
import { fieldOf, type ReplicaStore } from '@uw/sync-client/store';

type Body = Readonly<Record<string, unknown>>;
type Check = (store: ReplicaStore, held: ReadonlySet<string>, body: Body) => Promise<boolean>;

const WIKI_TYPE = 'knowledge';
const WRITTEN_BY_ITS_PERSON = 'profile';
const SENSITIVE_AREAS: ReadonlySet<string> = new Set(['60-69', '70-79']);
export const OFFLINE_TASK_FIELDS = ['title', 'status', 'due', 'description'] as const;
const taskFields: ReadonlySet<string> = new Set(OFFLINE_TASK_FIELDS);
const newTaskValues: ReadonlySet<string> = new Set(['status', 'due', 'description']);

function offlineCreatable([type, definition]: readonly [string, PageTypeDefinition]): boolean {
  if (definition.offlineEligibility !== 'sync' || isCollectionPageType(type)) return false;
  if (type === WRITTEN_BY_ITS_PERSON || definition.bodyProblems !== undefined) return false;
  return type === WIKI_TYPE || definition.frontmatter.safeParse({}).success;
}

export function offlinePageTypes(): readonly string[] {
  return Object.entries(pageTypeRegistry)
    .filter(offlineCreatable)
    .map(([type]) => type);
}

function read(body: Body, field: string): unknown {
  return new Map(Object.entries(body)).get(field);
}

function text(body: Body, field: string): string {
  const value = read(body, field);
  return typeof value === 'string' ? value : '';
}

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
}

export function heldAreas(held: readonly JdArea[]): ReadonlySet<string> {
  return new Set(held.filter((area) => !SENSITIVE_AREAS.has(area)));
}

export function changeableHere(held: readonly JdArea[], area: string): boolean {
  return heldAreas(held).has(area);
}

async function heldPage(store: ReplicaStore, held: ReadonlySet<string>, pageId: string) {
  const row = await store.getRow('pages', pageId);
  return row !== null && held.has(row.jdArea) ? row : null;
}

async function heldTask(store: ReplicaStore, held: ReadonlySet<string>, taskId: string) {
  const row = await store.getRow('tasks', taskId);
  return row !== null && held.has(row.jdArea) ? row : null;
}

const updatePage: Check = async (store, held, body) => {
  const row = await heldPage(store, held, text(body, 'pageId'));
  if (row === null) return false;
  const kept = ['slug', 'parentId', 'frontmatter', 'status'] as const;
  return kept.every((field) => same(read(body, field), fieldOf(row, field)));
};

const commentPage: Check = async (store, held, body) =>
  (await heldPage(store, held, text(body, 'pageId'))) !== null;

const createPage: Check = async (store, held, body) => {
  if (!held.has(text(body, 'jdArea')) || read(body, 'status') !== 'draft') return false;
  if (!offlinePageTypes().includes(text(body, 'type'))) return false;
  const parentId = read(body, 'parentId');
  return parentId === null || (await heldPage(store, held, text(body, 'parentId'))) !== null;
};

export async function shownTaskFields(
  store: ReplicaStore,
  area: string,
): Promise<ReadonlySet<string>> {
  const rows = await store.listByIndex('tasks_by_area', area);
  return new Set(
    [...newTaskValues].filter((field) => rows.some((row) => fieldOf(row, field) !== undefined)),
  );
}

const createRow: Check = async (store, held, body) => {
  const values = read(body, 'values');
  const keys = typeof values === 'object' && values !== null ? Object.keys(values) : [];
  if (read(body, 'collection') !== 'tasks' || (read(body, 'template') ?? null) !== null) {
    return false;
  }
  const area = text(body, 'jdArea');
  if (!held.has(area)) return false;
  const shown = await shownTaskFields(store, area);
  return keys.every((key) => shown.has(key));
};

const setProperty: Check = async (store, held, body) => {
  const property = text(body, 'property');
  if (read(body, 'collection') !== 'tasks' || !taskFields.has(property)) return false;
  const row = await heldTask(store, held, text(body, 'rowId'));
  return row !== null && taskValue(row, property) !== undefined;
};

const commentTask: Check = async (store, held, body) =>
  (await heldTask(store, held, text(body, 'taskId'))) !== null;

const checkTaskItem: Check = async (store, held, body) => {
  const row = await heldTask(store, held, text(body, 'taskId'));
  return row !== null && row.description !== undefined;
};

const checks: ReadonlyMap<string, Check> = new Map<string, Check>([
  ['update_page', updatePage],
  ['comment_page', commentPage],
  ['create_page', createPage],
  ['create_row', createRow],
  ['set_property', setProperty],
  ['comment_task', commentTask],
  ['check_task_item', checkTaskItem],
]);

export async function mayKeepOffline(
  store: ReplicaStore,
  command: string,
  body: Body,
): Promise<boolean> {
  const check = checks.get(command);
  if (check === undefined) return false;
  return check(store, heldAreas((await store.getMeta())?.held ?? []), body);
}
