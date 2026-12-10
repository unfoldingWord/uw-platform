import { areaOfCategory, type JdArea } from '@uw/contracts';
import type { ReplicaStore } from './store.ts';

async function keysInAreas(
  store: ReplicaStore,
  index: 'pages_by_area' | 'tasks_by_area',
  areas: readonly JdArea[],
): Promise<string[]> {
  const found = await Promise.all(areas.map((area) => store.listByIndex(index, area)));
  return found.flat().map((row) => row.id);
}

async function childKeys(
  store: ReplicaStore,
  index: 'page_comments_by_page' | 'task_comments_by_task',
  parents: readonly string[],
): Promise<string[]> {
  const found = await Promise.all(parents.map((parent) => store.listByIndex(index, parent)));
  return found.flat().map((row) => row.id);
}

async function purgeCollections(store: ReplicaStore, areas: readonly JdArea[]): Promise<void> {
  const inAreas = new Set<string>(areas);
  const collections = (await store.listRows('collections')).filter((row) =>
    inAreas.has(row.jdArea),
  );
  const gone = new Set(collections.map((row) => row.id));
  const properties = (await store.listRows('collection_properties')).filter((row) =>
    gone.has(row.collectionId),
  );
  await store.deleteRows(
    'collection_properties',
    properties.map((row) => row.id),
  );
  await store.deleteRows('collections', [...gone]);
}

const DIRECTORY_AREA: JdArea = '00-09';

export async function purgeUnreadable(
  store: ReplicaStore,
  areas: readonly JdArea[],
): Promise<void> {
  const gone = new Set<string>(areas);
  const categories = await store.listRows('jd_categories');
  const codes = categories.filter((row) => gone.has(areaOfCategory(row.code)));
  await store.deleteRows(
    'jd_categories',
    codes.map((row) => row.code),
  );
  if (!gone.has(DIRECTORY_AREA)) return;
  const people = await store.listRows('people');
  await store.deleteRows(
    'people',
    people.map((row) => row.id),
  );
}

export async function purgeRows(store: ReplicaStore, areas: readonly JdArea[]): Promise<void> {
  if (areas.length === 0) return;
  const pages = await keysInAreas(store, 'pages_by_area', areas);
  const tasks = await keysInAreas(store, 'tasks_by_area', areas);
  await store.deleteRows('page_comments', await childKeys(store, 'page_comments_by_page', pages));
  await store.deleteRows('task_comments', await childKeys(store, 'task_comments_by_task', tasks));
  await store.deleteRows('pages', pages);
  await store.deleteRows('tasks', tasks);
  await purgeCollections(store, areas);
}
