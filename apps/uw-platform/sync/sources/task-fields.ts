import type { PropertyDefinition } from '@uw/contracts';
import type { PropertyAccess } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { loadCollection } from '../../collections/definitions.ts';
import { mayReadCollection } from '../../collections/reader.ts';
import { accessOf, scopeFor } from '../../collections/query/scope.ts';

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

const TASKS_COLLECTION = 'tasks';

function fieldOf(property: PropertyDefinition): TaskField | undefined {
  return property.source.kind === 'column' ? fieldsByColumn.get(property.source.column) : undefined;
}

function shows(property: PropertyDefinition, access: PropertyAccess): boolean {
  return access === 'all' && property.classification !== 'sensitive';
}

export async function shownTaskFields(
  db: Executor,
  actor: Principal,
  at: Date,
): Promise<ReadonlySet<TaskField> | null> {
  const stored = await loadCollection(db, TASKS_COLLECTION);
  if (stored === null || !mayReadCollection(stored, actor, at)) return null;
  const scope = scopeFor(stored.definition, stored.id, actor, at);
  const shown = new Set<TaskField>();
  for (const property of stored.definition.properties) {
    const field = fieldOf(property);
    if (field !== undefined && shows(property, accessOf(scope, property))) shown.add(field);
  }
  return shown;
}
