import type { SyncCollection } from '@uw/contracts';
import { collectionByKey } from './collections.tsx';
import type { ScreenContext, Shown } from './context.ts';
import { missingScreen, pageDocument } from './page.tsx';
import { collectionPath, offlinePaths } from './paths.ts';
import { taskDocument } from './task.tsx';

async function rowBody(context: ScreenContext, collection: SyncCollection, rowId: string) {
  if (collection.rowSource === 'tasks') {
    const task = await context.store.getRow('tasks', rowId);
    if (task === null) return null;
    const all = await context.store.listRows('collection_properties');
    const properties = all.filter((property) => property.collectionId === collection.id);
    return { title: task.title, body: await taskDocument(context, task, properties) };
  }
  const page = await context.store.getRow('pages', rowId);
  if (page === null || page.collectionId !== collection.id) return null;
  return { title: page.title, body: await pageDocument(context, page) };
}

export async function rowScreen(
  context: ScreenContext,
  params: ReadonlyMap<string, string>,
): Promise<Shown> {
  const collection = await collectionByKey(context, params.get('key') ?? '');
  const shown =
    collection === null ? null : await rowBody(context, collection, params.get('id') ?? '');
  if (collection === null || shown === null) {
    return missingScreen('This row is not on this device', offlinePaths.collections);
  }
  const crumbs = [
    { label: 'Collections', href: offlinePaths.collections },
    { label: collection.name, href: collectionPath(collection.key) },
    { label: shown.title },
  ];
  return { title: shown.title, current: collectionPath(collection.key), crumbs, body: shown.body };
}
