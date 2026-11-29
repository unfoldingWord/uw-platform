import type { Child } from 'hono/jsx';
import { rowQuerySchema, type CollectionRow, type FilterGroup } from '@uw/contracts';
import { can } from '@uw/core/acl';
import { formatDate } from '@uw/core/dates';
import { EmptyState } from '@uw/ui/components/empty-state.tsx';
import { ListRow, RowList } from '@uw/ui/components/list-row.tsx';
import { PersonAvatars, type PersonChipPerson } from '@uw/ui/components/person-chip.tsx';
import type { Executor } from '@uw/db/client';
import { loadCollection } from '../../collections/definitions.ts';
import { personIdsIn, valueOf } from '../../collections/display.ts';
import { readRows } from '../../collections/reader.ts';
import { checklistOf } from '../../tasks/checklist.ts';
import type { ScreenKernel } from './frame.tsx';
import { collectionRowPath } from './paths.ts';
import { personChipsFor, type PersonChips } from './person.tsx';
import { RowCheck } from './task-controls.tsx';

const DAY_MS = 86_400_000;
const MOST_LISTED = 20;

export type ReadTasks = {
  readonly rows: readonly CollectionRow[];
  readonly people: PersonChips;
  readonly mayWrite: (row: CollectionRow) => boolean;
  readonly today: string;
};

function text(row: CollectionRow, key: string): string {
  const value = valueOf(row, key);
  return typeof value === 'string' ? value : '';
}

function dueWords(due: string, today: string): string {
  if (due === '') return '';
  const days = Math.round((Date.parse(due) - Date.parse(today)) / DAY_MS);
  if (days === 0) return 'Due today';
  if (days === -1) return '1 day late';
  if (days < 0) return `${String(-days)} days late`;
  return `Due ${due}`;
}

function Meta(props: { readonly row: CollectionRow; readonly today: string }) {
  const { row } = props;
  const checklist = checklistOf(text(row, 'description'));
  const parts = [
    dueWords(text(row, 'due'), props.today),
    checklist.total === 0 ? '' : `${String(checklist.done)} of ${String(checklist.total)} done`,
    row.jdArea ?? '',
  ].filter((part) => part !== '');
  return parts.length === 0 ? undefined : <>{parts.join(' · ')}</>;
}

function Assignees(props: { readonly row: CollectionRow; readonly people: PersonChips }) {
  const ids = valueOf(props.row, 'assignees');
  const list = Array.isArray(ids) ? ids.map(String) : [];
  const people = list.flatMap((id): PersonChipPerson[] => {
    const person = props.people.get(id);
    return person === undefined ? [] : [person];
  });
  return people.length === 0 ? undefined : <PersonAvatars people={people} />;
}

export function TaskLines(props: {
  readonly label: string;
  readonly read: ReadTasks;
  readonly empty: string;
  readonly hrefOf?: ((row: CollectionRow) => string) | undefined;
  readonly trailOf?: ((row: CollectionRow) => Child) | undefined;
}) {
  const { read } = props;
  if (read.rows.length === 0) return <EmptyState title={props.empty} />;
  return (
    <RowList label={props.label}>
      {read.rows.map((row) => (
        <ListRow
          lead={
            <RowCheck
              row={{
                collection: 'tasks',
                rowId: row.id,
                title: row.title,
                status: text(row, 'status'),
                writable: read.mayWrite(row),
              }}
            />
          }
          title={row.title === '' ? 'Untitled' : row.title}
          href={props.hrefOf?.(row) ?? collectionRowPath('tasks', row.id)}
          meta={Meta({ row, today: read.today })}
          trail={
            props.trailOf === undefined
              ? Assignees({ row, people: read.people })
              : props.trailOf(row)
          }
        />
      ))}
    </RowList>
  );
}

export async function readTasks(
  db: Executor,
  screen: ScreenKernel,
  filter: FilterGroup,
): Promise<ReadTasks | null> {
  const stored = await loadCollection(db, 'tasks');
  if (stored === null) return null;
  const { actor } = screen.caller;
  const query = rowQuerySchema.parse({
    filter,
    sorts: [{ property: 'due', direction: 'asc' }],
    limit: MOST_LISTED,
  });
  const read = await readRows(db, stored, actor, screen.at, { query, view: null });
  if (!read.ok) return null;
  const { rows } = read.value;
  const reading = { reader: actor, at: screen.at };
  return {
    rows,
    people: await personChipsFor(db, reading, personIdsIn(rows, stored.definition.properties)),
    mayWrite: (row) =>
      row.jdArea !== null && can(actor, 'write', { kind: 'area', area: row.jdArea }, screen.at),
    today: formatDate(screen.at),
  };
}
