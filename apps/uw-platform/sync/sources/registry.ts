import type { SyncTable } from '@uw/contracts';
import type { AnySource } from '../source.ts';
import { collectionPropertiesSource } from './collection-properties.ts';
import { collectionsSource } from './collections.ts';
import { jdCategoriesSource } from './jd-categories.ts';
import { pageCommentsSource } from './page-comments.ts';
import { pagesSource } from './pages.ts';
import { peopleSource } from './people.ts';
import { taskCommentsSource } from './task-comments.ts';
import { tasksSource } from './tasks.ts';

const ordered: readonly AnySource[] = [
  collectionsSource,
  collectionPropertiesSource,
  jdCategoriesSource,
  peopleSource,
  pagesSource,
  pageCommentsSource,
  tasksSource,
  taskCommentsSource,
];

export const syncSources: ReadonlyMap<SyncTable, AnySource> = new Map(
  ordered.map((source) => [source.table, source]),
);

export const bootOrder: readonly AnySource[] = ordered;
