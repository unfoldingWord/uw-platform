import type { JdArea, PropertyDefinition } from '@uw/contracts';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { loadCollection } from '../../collections/definitions.ts';
import { mayReadCollection } from '../../collections/reader.ts';
import { readsOnRow, scopeFor, type Scope } from '../../collections/query/scope.ts';

export type TaskField =
  'status' | 'assignees' | 'priority' | 'due' | 'tags' | 'pageId' | 'description';

const fieldsByColumn: ReadonlyMap<string, TaskField> = new Map([
  ['status', 'status'],
  ['assignees', 'assignees'],
  ['priority', 'priority'],
  ['due', 'due'],
  ['tags', 'tags'],
  ['page_id', 'pageId'],
  ['description', 'description'],
]);

export type ShownTaskFields = (area: JdArea) => ReadonlySet<TaskField>;

const TASKS_COLLECTION = 'tasks';

function fieldOf(property: PropertyDefinition): TaskField | undefined {
  return property.source.kind === 'column' ? fieldsByColumn.get(property.source.column) : undefined;
}

function shows(scope: Scope, property: PropertyDefinition, area: JdArea): boolean {
  if (property.classification === 'sensitive') return false;
  return readsOnRow(scope, property, { area, ownerId: null });
}

export async function shownTaskFields(
  db: Executor,
  actor: Principal,
  at: Date,
): Promise<ShownTaskFields | null> {
  const stored = await loadCollection(db, TASKS_COLLECTION);
  if (stored === null || !mayReadCollection(stored, actor, at)) return null;
  const scope = scopeFor(stored.definition, stored.id, actor, at);
  const fields = stored.definition.properties.flatMap((property) => {
    const field = fieldOf(property);
    return field === undefined ? [] : [{ field, property }];
  });
  return (area) =>
    new Set(
      fields.filter(({ property }) => shows(scope, property, area)).map(({ field }) => field),
    );
}
