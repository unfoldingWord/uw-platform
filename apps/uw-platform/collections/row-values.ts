import {
  isWritableProperty,
  propertyValueSchema,
  type ErrorReason,
  type JdArea,
  type PropertyDefinition,
} from '@uw/contracts';
import { z } from 'zod';
import { readsOnRow, type Scope } from './query/scope.ts';

export type WrittenRow = { readonly area: JdArea | null; readonly ownerId: string | null };

export type Checked =
  | { readonly ok: true; readonly property: PropertyDefinition; readonly value: unknown }
  | { readonly ok: false; readonly reason: ErrorReason };

const relationValue = (property: PropertyDefinition) => {
  const multiple = property.config.type === 'relation' && property.config.relation.multiple;
  return multiple
    ? z
        .array(z.uuid())
        .max(200)
        .refine((v) => new Set(v).size === v.length)
    : z.uuid().nullable();
};

function writable(scope: Scope, property: PropertyDefinition, row: WrittenRow): boolean {
  return isWritableProperty(property) && readsOnRow(scope, property, row);
}

export function checkValue(scope: Scope, key: string, value: unknown, row: WrittenRow): Checked {
  const property = scope.definition.properties.find((p) => p.key === key);
  if (property === undefined) return { ok: false, reason: 'property_not_found' };
  if (!writable(scope, property, row)) return { ok: false, reason: 'property_not_writable' };
  const schema =
    property.config.type === 'relation' ? relationValue(property) : propertyValueSchema(property);
  if (schema === null) return { ok: false, reason: 'property_not_writable' };
  const parsed = schema.safeParse(value);
  if (!parsed.success) return { ok: false, reason: 'invalid_value' };
  return { ok: true, property, value: parsed.data };
}

export function listOf(value: unknown): string[] {
  if (value === null || value === undefined) return [];
  return Array.isArray(value) ? value.map(String) : [String(value)];
}

export function columnOf(property: PropertyDefinition): string | null {
  return property.source.kind === 'column' ? property.source.column : null;
}
