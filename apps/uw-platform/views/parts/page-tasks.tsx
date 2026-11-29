import type { Child } from 'hono/jsx';
import type { CollectionRow, FilterGroup } from '@uw/contracts';
import { Section } from '@uw/ui/components/section.tsx';
import type { Executor } from '@uw/db/client';
import { loadCollection, type StoredCollection } from '../../collections/definitions.ts';
import { writableAreas } from './area-choices.ts';
import type { ScreenKernel } from './frame.tsx';
import { collectionRowPath } from './paths.ts';
import { readTasks, shownCount, TaskLines } from './task-lines.tsx';
import { TaskQuickAdd } from './task-quick-add.tsx';

const OPEN_GROUPS = ['to_do', 'in_progress'];

async function linkingProperty(db: Executor, stored: StoredCollection): Promise<string | null> {
  if (stored.definition.rowSource !== 'pages') return null;
  const tasks = await loadCollection(db, 'tasks');
  const found = tasks?.definition.properties.find(
    (property) =>
      property.config.type === 'relation' &&
      !property.config.relation.multiple &&
      property.config.relation.target === stored.definition.key,
  );
  return found?.key ?? null;
}

function openOn(property: string, rowId: string): FilterGroup {
  return {
    kind: 'group',
    conjunction: 'and',
    children: [
      { kind: 'condition', property, operator: 'contains', value: rowId },
      {
        kind: 'group',
        conjunction: 'or',
        children: OPEN_GROUPS.map((group) => ({
          kind: 'condition',
          property: 'status',
          operator: 'group_is',
          value: group,
        })),
      },
    ],
  };
}

export async function pageTasks(props: {
  readonly db: Executor;
  readonly screen: ScreenKernel;
  readonly stored: StoredCollection;
  readonly row: CollectionRow;
  readonly cursor: string | null;
}): Promise<Child> {
  const property = await linkingProperty(props.db, props.stored);
  if (property === null) return null;
  const read = await readTasks(
    props.db,
    props.screen,
    openOn(property, props.row.id),
    props.cursor,
  );
  const page = collectionRowPath(props.stored.definition.key, props.row.id);
  const pageHref = (cursor: string | null) =>
    `${page}${cursor === null ? '' : `?tasks_after=${cursor}`}#tasks`;
  if (read === null) return null;
  const { actor } = props.screen.caller;
  return (
    <Section title="Tasks" headingId="tasks" sub={shownCount(read, 'open')}>
      <TaskLines
        label="Open tasks"
        read={read}
        empty="No open tasks on this page yet."
        pageHref={pageHref}
      />
      <TaskQuickAdd
        scope={props.row.id}
        areas={writableAreas(actor, props.screen.at)}
        area={props.row.jdArea}
        project={props.row.id}
      />
    </Section>
  );
}
