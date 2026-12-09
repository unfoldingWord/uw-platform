import type { SyncCollectionProperty, SyncPage, SyncTask } from '@uw/contracts';
import { taskValue } from '@uw/sync-client/conflict';
import { nameOf, type ScreenContext } from './context.ts';

type Json = SyncCollectionProperty['definition'][string];

function field(value: unknown, name: string): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  return new Map(Object.entries(value)).get(name);
}

export function optionsOf(property: SyncCollectionProperty): ReadonlyMap<string, string> {
  const options = field(field(property.definition, 'config'), 'options');
  if (!Array.isArray(options)) return new Map();
  return new Map(
    options
      .map((option: unknown) => [field(option, 'id'), field(option, 'name')] as const)
      .filter((pair): pair is readonly [string, string] =>
        pair.every((part) => typeof part === 'string'),
      ),
  );
}

function scalarText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return JSON.stringify(value);
}

function oneText(context: ScreenContext, property: SyncCollectionProperty, value: unknown): string {
  if (typeof value !== 'string') return scalarText(value);
  if (property.type === 'person') return nameOf(context, value);
  return optionsOf(property).get(value) ?? value;
}

export function valueText(
  context: ScreenContext,
  property: SyncCollectionProperty,
  value: unknown,
): string {
  if (Array.isArray(value)) return value.map((one) => oneText(context, property, one)).join(', ');
  return oneText(context, property, value);
}

export function taskCell(task: SyncTask, property: SyncCollectionProperty): unknown {
  return taskValue(task, property.key);
}

export function pageCell(page: SyncPage, property: SyncCollectionProperty): Json | undefined {
  if (property.type === 'title') return page.title;
  return new Map(Object.entries(page.frontmatter)).get(property.key);
}

export function byPosition(left: SyncCollectionProperty, right: SyncCollectionProperty): number {
  return left.position - right.position;
}
