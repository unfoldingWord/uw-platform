export const parityIds = {
  strategy: '0b000000-0000-4000-8000-000000000001',
  innovation: '0b000000-0000-4000-8000-000000000002',
  security: '0b000000-0000-4000-8000-000000000003',
  runbook: '0b000000-0000-4000-8000-000000000004',
  policy: '0b000000-0000-4000-8000-000000000005',
  calendar: '0c000000-0000-4000-8000-000000000001',
  board: 'c0110000-0000-4000-8000-000000000102',
  table: 'c0110000-0000-4000-8000-000000000103',
} as const;

type ParityFamily =
  'today' | 'wiki' | 'page' | 'edit' | 'collections' | 'collection' | 'task' | 'out_of_scope';

export type ParityPath = {
  readonly name: string;
  readonly family: ParityFamily;
  readonly path: string;
};

const strategy = `/pages/${parityIds.strategy}`;
const tasks = '/collections/tasks';

export function parityPaths(task: string): readonly ParityPath[] {
  return [
    { name: 'today', family: 'today', path: '/' },
    { name: 'wiki', family: 'wiki', path: '/wiki' },
    { name: 'wiki-category', family: 'wiki', path: '/wiki/01' },
    { name: 'wiki-area', family: 'wiki', path: '/wiki/areas/30-39' },
    { name: 'page', family: 'page', path: strategy },
    { name: 'page-comments', family: 'page', path: `${strategy}/comments` },
    { name: 'page-version', family: 'page', path: `${strategy}/versions/1` },
    { name: 'page-policy', family: 'page', path: `/pages/${parityIds.policy}` },
    { name: 'page-edit', family: 'edit', path: `${strategy}/edit` },
    { name: 'wiki-new', family: 'edit', path: '/wiki/new' },
    { name: 'collections', family: 'collections', path: '/collections' },
    { name: 'collection', family: 'collection', path: tasks },
    { name: 'view-table', family: 'collection', path: `${tasks}/views/${parityIds.table}` },
    { name: 'view-board', family: 'collection', path: `${tasks}/views/${parityIds.board}` },
    { name: 'view-calendar', family: 'collection', path: `${tasks}/views/${parityIds.calendar}` },
    { name: 'task', family: 'task', path: `${tasks}/rows/${task}` },
    { name: 'out-of-scope', family: 'out_of_scope', path: '/search' },
  ];
}
