export const offlinePaths = {
  home: '/',
  wiki: '/wiki',
  collections: '/collections',
  tasks: '/collections/tasks',
  newPage: '/offline/new-page',
  newTask: '/offline/new-task',
  reconnect: '/offline/reconnect',
} as const;

export function pagePath(pageId: string): string {
  return `/pages/${encodeURIComponent(pageId)}`;
}

export function pageEditPath(pageId: string): string {
  return `${pagePath(pageId)}/edit`;
}

export function collectionPath(key: string): string {
  return `/collections/${encodeURIComponent(key)}`;
}

export function rowPath(key: string, rowId: string): string {
  return `${collectionPath(key)}/rows/${encodeURIComponent(rowId)}`;
}

export const PAGES_ENDPOINT = '/api/pages/commands';
export const COLLECTIONS_ENDPOINT = '/api/collections/commands';
