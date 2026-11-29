import type { Child } from 'hono/jsx';
import {
  isWritableProperty,
  type CollectionDefinition,
  type CollectionRow,
  type PropertyDefinition,
  type RowsReply,
} from '@uw/contracts';
import { KanbanCard, type ShownFact } from '@uw/ui/components/kanban-card.tsx';
import { Section } from '@uw/ui/components/section.tsx';
import { Table } from '@uw/ui/components/table.tsx';
import { domId } from '@uw/ui/components/text.ts';
import { CellValue, propertyValue, RowTitle } from './collection-cells.tsx';
import { CellPicker, currentChoices, merged } from './cell-picker.tsx';
import { PropertyEditor, type Choice } from './collection-edit.tsx';
import { drawnTable } from './collection-table.tsx';
import { SearchAll, type Found } from './relation-picker.tsx';
import type { PersonChips } from './person.tsx';

export type LayoutProps = {
  readonly definition: CollectionDefinition;
  readonly reply: RowsReply;
  readonly personChips: PersonChips;
  readonly mayWrite: (row: CollectionRow) => boolean;
  readonly people: readonly Choice[];
  readonly relations: ReadonlyMap<string, Found>;
  readonly areas: readonly Choice[];
  readonly rowHref: (row: CollectionRow) => string;
  readonly covers: ReadonlyMap<string, string>;
  readonly month: string;
  readonly sums: ReadonlyMap<string, number> | null;
};

const inlineTypes: ReadonlySet<string> = new Set([
  'text',
  'number',
  'date',
  'select',
  'status',
  'checkbox',
  'url',
  'email',
  'phone',
]);

function shownProperties(props: LayoutProps): readonly PropertyDefinition[] {
  return props.reply.columns.flatMap((column) =>
    props.definition.properties.filter((p) => p.key === column.key && p.config.type !== 'title'),
  );
}

const pickedTypes: ReadonlySet<string> = new Set([
  'title',
  'person',
  'multi_select',
  'relation',
  'area',
]);

function editTarget(layout: LayoutProps, row: CollectionRow, property: PropertyDefinition) {
  const value = propertyValue(row, property.key);
  const current = currentChoices(value, layout.personChips);
  const { type } = property.config;
  return {
    collection: layout.definition.key,
    rowId: row.id,
    rowTitle: row.title,
    property,
    value,
    compact: !pickedTypes.has(type),
    people: merged(layout.people, type === 'person' ? current : []),
    rows: merged(
      layout.relations.get(property.key)?.choices ?? [],
      type === 'relation' ? current : [],
    ),
    areas: layout.areas,
  };
}

function picked(layout: LayoutProps, row: CollectionRow, property: PropertyDefinition): Child {
  const target = editTarget(layout, row, property);
  const name = row.title === '' ? 'Untitled' : row.title;
  const shown =
    property.config.type === 'title' ? (
      <RowTitle collection={layout.definition.key} row={row} href={layout.rowHref(row)} />
    ) : (
      <CellValue property={property} value={target.value} people={layout.personChips} />
    );
  return (
    <CellPicker
      id={domId('pick', row.id, property.key)}
      label={`Change ${property.name.toLowerCase()} of ${name}`}
      shown={shown}
      editor={
        <>
          <PropertyEditor target={target} />
          {(layout.relations.get(property.key)?.next ?? null) === null ? null : (
            <SearchAll collection={layout.definition.key} rowId={row.id} property={property} />
          )}
        </>
      }
    />
  );
}

function editableIn(layout: LayoutProps, row: CollectionRow, property: PropertyDefinition) {
  return layout.mayWrite(row) && isWritableProperty(property);
}

function cell(layout: LayoutProps, row: CollectionRow, property: PropertyDefinition): Child {
  const value = propertyValue(row, property.key);
  const writable = editableIn(layout, row, property);
  if (writable && pickedTypes.has(property.config.type)) return picked(layout, row, property);
  if (!writable || !inlineTypes.has(property.config.type)) {
    return <CellValue property={property} value={value} people={layout.personChips} />;
  }
  return <PropertyEditor target={editTarget(layout, row, property)} />;
}

function titleCell(layout: LayoutProps, row: CollectionRow): Child {
  const title = layout.definition.properties.find((p) => p.config.type === 'title');
  if (title === undefined || !editableIn(layout, row, title)) {
    return <RowTitle collection={layout.definition.key} row={row} href={layout.rowHref(row)} />;
  }
  return picked(layout, row, title);
}

export function TableLayout(props: LayoutProps) {
  const withheld = new Set(props.reply.withheld);
  const drawn = drawnTable({
    properties: props.definition.properties.filter(
      (p) => p.config.type !== 'title' && !withheld.has(p.key),
    ),
    view: props.reply.view,
    rows: props.reply.rows,
    cell: (row, property) => cell(props, row, property),
    titleCell: (row) => titleCell(props, row),
  });
  return <Table caption={props.definition.name} columns={drawn.columns} rows={drawn.rows} />;
}

export function rowFacts(layout: LayoutProps, row: CollectionRow): readonly ShownFact[] {
  return shownProperties(layout).map((property) => ({
    label: property.name,
    value: (
      <CellValue
        property={property}
        value={propertyValue(row, property.key)}
        people={layout.personChips}
      />
    ),
  }));
}

export function ListLayout(props: LayoutProps) {
  const shown = shownProperties(props);
  return (
    <ul
      aria-label={props.definition.name}
      class="m-0 flex list-none flex-col divide-y divide-line-soft p-0"
    >
      {props.reply.rows.map((row) => (
        <li class="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm">
          <span class="min-w-0 text-base font-semibold">
            <RowTitle collection={props.definition.key} row={row} href={props.rowHref(row)} />
          </span>
          {shown.map((property) => (
            <span class="flex items-center gap-1 text-text-2">
              <span class="sr-only">{`${property.name}: `}</span>
              <CellValue
                property={property}
                value={propertyValue(row, property.key)}
                people={props.personChips}
              />
            </span>
          ))}
        </li>
      ))}
    </ul>
  );
}

function Grid(props: { readonly layout: LayoutProps; readonly rows: readonly CollectionRow[] }) {
  const { layout } = props;
  return (
    <div class="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
      {props.rows.map((row) => (
        <KanbanCard
          title={row.title === '' ? 'Untitled' : row.title}
          href={layout.rowHref(row)}
          meta={[]}
          facts={rowFacts(layout, row)}
          cover={layout.covers.get(row.id)}
        />
      ))}
    </div>
  );
}

export function GalleryLayout(props: LayoutProps) {
  const groups = props.reply.groups;
  if (groups === null) return <Grid layout={props} rows={props.reply.rows} />;
  const viewId = props.reply.view?.id ?? '';
  return (
    <div class="flex flex-col gap-7">
      {groups
        .filter((group) => group.visible)
        .map((group) => (
          <Section
            title={group.label}
            headingId={domId('gallery', viewId, group.value)}
            sub={String(group.count)}
          >
            <Grid
              layout={props}
              rows={props.reply.rows.filter((row) => row.group === group.value)}
            />
          </Section>
        ))}
    </div>
  );
}
