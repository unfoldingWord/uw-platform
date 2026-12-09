import type { SyncCollection, SyncCollectionProperty } from '@uw/contracts';
import { ButtonLink } from '@uw/ui/components/button.tsx';
import { EmptyState } from '@uw/ui/components/empty-state.tsx';
import { ListRow, RowList } from '@uw/ui/components/list-row.tsx';
import { Note } from '@uw/ui/components/note.tsx';
import { Table } from '@uw/ui/components/table.tsx';
import { TextLink } from '@uw/ui/components/text-link.tsx';
import { ListShape } from '@uw/ui/shapes/list.tsx';
import type { ScreenContext, Shown } from './context.ts';
import { missingScreen } from './page.tsx';
import { collectionPath, offlinePaths, rowPath } from './paths.ts';
import { byPosition, pageCell, taskCell, valueText } from './values.ts';

type Row = { readonly id: string; readonly title: string; readonly cells: Map<string, unknown> };

export async function collectionsScreen(context: ScreenContext): Promise<Shown> {
  const collections = await context.store.listRows('collections');
  const sorted = [...collections].sort((left, right) => left.name.localeCompare(right.name));
  const body = (
    <ListShape
      head={{ title: 'Collections', lede: 'Every row of each collection on this device.' }}
    >
      {sorted.length === 0 ? (
        <EmptyState title="No collections on this device" />
      ) : (
        <RowList label="Collections">
          {sorted.map((collection) => (
            <ListRow
              title={collection.name}
              href={collectionPath(collection.key)}
              meta={collection.jdArea}
            />
          ))}
        </RowList>
      )}
    </ListShape>
  );
  const crumbs = [{ label: 'Collections' }];
  return { title: 'Collections', current: offlinePaths.collections, crumbs, body };
}

export async function collectionByKey(
  context: ScreenContext,
  key: string,
): Promise<SyncCollection | null> {
  const collections = await context.store.listRows('collections');
  return collections.find((collection) => collection.key === key) ?? null;
}

async function rowsOf(context: ScreenContext, collection: SyncCollection, shown: Props) {
  if (collection.rowSource === 'tasks') {
    const tasks = await context.store.listRows('tasks');
    return tasks.map((task) => rowOf(task.id, task.title, shown, (p) => taskCell(task, p)));
  }
  const pages = await context.store.listByIndex('pages_by_collection', collection.id);
  return pages.map((page) => rowOf(page.id, page.title, shown, (p) => pageCell(page, p)));
}

type Props = readonly SyncCollectionProperty[];

function rowOf(
  id: string,
  title: string,
  shown: Props,
  cell: (property: SyncCollectionProperty) => unknown,
): Row {
  return { id, title, cells: new Map(shown.map((property) => [property.key, cell(property)])) };
}

const TITLE = 'title';

function cellsOf(context: ScreenContext, collection: SyncCollection, shown: Props, row: Row) {
  const cells = shown.map(
    (property) =>
      [property.key, valueText(context, property, row.cells.get(property.key))] as const,
  );
  const title = <TextLink href={rowPath(collection.key, row.id)}>{row.title}</TextLink>;
  return Object.fromEntries([[TITLE, title], ...cells]);
}

function columnsOf(shown: Props) {
  return [
    { key: TITLE, label: 'Title' },
    ...shown.map((property) => ({ key: property.key, label: property.name })),
  ];
}

async function Rows(props: {
  readonly context: ScreenContext;
  readonly collection: SyncCollection;
}) {
  const { context, collection } = props;
  const all = await context.store.listRows('collection_properties');
  const shown = all
    .filter((property) => property.collectionId === collection.id && property.type !== TITLE)
    .sort(byPosition);
  const rows = await rowsOf(context, collection, shown);
  if (rows.length === 0) return <EmptyState title="No rows on this device" />;
  return (
    <Table
      caption={collection.name}
      columns={columnsOf(shown)}
      rows={rows.map((row) => cellsOf(context, collection, shown, row))}
      rowKeys={rows.map((row) => row.id)}
    />
  );
}

function Body(props: { readonly context: ScreenContext; readonly collection: SyncCollection }) {
  const { collection } = props;
  if (collection.rowSource === 'people') {
    return <Note tone="held">This collection lists people. It requires connectivity.</Note>;
  }
  return (
    <>
      <Note>Saved views need a connection. Every row is shown here with its properties.</Note>
      <Rows context={props.context} collection={collection} />
    </>
  );
}

export async function collectionScreen(
  context: ScreenContext,
  params: ReadonlyMap<string, string>,
): Promise<Shown> {
  const collection = await collectionByKey(context, params.get('key') ?? '');
  if (collection === null) {
    return missingScreen('This collection is not on this device', offlinePaths.collections);
  }
  const actions =
    collection.rowSource === 'tasks' ? (
      <ButtonLink href={offlinePaths.newTask} icon="plus" variant="primary">
        New task
      </ButtonLink>
    ) : undefined;
  const body = (
    <ListShape
      head={{ title: collection.name, lede: collection.description || undefined, actions }}
    >
      <Body context={context} collection={collection} />
    </ListShape>
  );
  const crumbs = [
    { label: 'Collections', href: offlinePaths.collections },
    { label: collection.name },
  ];
  return { title: collection.name, current: collectionPath(collection.key), crumbs, body };
}
