import { sql, type SQL } from 'drizzle-orm';
import type { CollectionDefinition, JdArea, PropertyDefinition, PropertyRule } from '@uw/contracts';
import { can, propertyAccess, readableAreas, type PropertyAccess } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import { formatDate } from '@uw/core/dates';

export type Scope = {
  readonly definition: CollectionDefinition;
  readonly collectionId: string;
  readonly actor: Principal;
  readonly at: Date;
  readonly today: string;
  readonly areas: readonly JdArea[] | 'all';
  readonly access: ReadonlyMap<string, RowAccess>;
  readonly grantingAreas: ReadonlyMap<string, readonly JdArea[]>;
  readonly targets: ReadonlyMap<string, Target>;
};

export type RowAccess = PropertyAccess | 'by_row_area';

type Reader = Pick<Scope, 'actor' | 'at' | 'areas'>;

type Reach = { readonly access: RowAccess; readonly areas: readonly JdArea[] };

export type Target = { readonly id: string; readonly definition: CollectionDefinition };

const PRIVATE_COLUMNS: ReadonlySet<string> = new Set([
  'phone',
  'mailing_address',
  'compliance_status',
  'compliance_due',
]);
const DIRECTORY_STEWARD: JdArea = '10-19';

function privateRowAccess(actor: Principal, at: Date): PropertyAccess {
  const row = {
    kind: 'row',
    table: 'directory_private',
    area: DIRECTORY_STEWARD,
    ownerId: null,
  } as const;
  if (can(actor, 'read', row, at)) return 'all';
  return actor.kind === 'person' && actor.personId !== null ? 'own' : 'none';
}

const breadth: ReadonlyMap<PropertyAccess, number> = new Map([
  ['none', 0],
  ['own', 1],
  ['all', 2],
]);

function narrower(left: PropertyAccess, right: PropertyAccess): PropertyAccess {
  return (breadth.get(left) ?? 0) <= (breadth.get(right) ?? 0) ? left : right;
}

const EVERY_AREA: readonly JdArea[] = Array.from({ length: 10 }, (_, decade) => {
  return `${decade}0-${decade}9`;
});

function rowAreaReach(reader: Reader, rule: PropertyRule): Reach {
  const { actor, at } = reader;
  const inScope = reader.areas === 'all' ? EVERY_AREA : reader.areas;
  const granting = inScope.filter((area) => propertyAccess(actor, rule, area, at) === 'all');
  if (inScope.length > 0 && granting.length === inScope.length) return { access: 'all', areas: [] };
  if (granting.length > 0) return { access: 'by_row_area', areas: granting };
  const [refusing] = inScope;
  if (refusing === undefined) return { access: 'none', areas: [] };
  return { access: propertyAccess(actor, rule, refusing, at), areas: [] };
}

function reachOf(
  reader: Reader,
  definition: CollectionDefinition,
  property: PropertyDefinition,
): Reach {
  const { rule } = property;
  if (rule !== null && rule.steward === null && definition.rowSource !== 'people') {
    return rowAreaReach(reader, rule);
  }
  const declared = propertyAccess(reader.actor, rule, definition.jdArea, reader.at);
  const column = property.source.kind === 'column' ? property.source.column : '';
  if (definition.rowSource !== 'people' || !PRIVATE_COLUMNS.has(column)) {
    return { access: declared, areas: [] };
  }
  return { access: narrower(declared, privateRowAccess(reader.actor, reader.at)), areas: [] };
}

export function accessOnEveryRow(
  reader: Reader,
  definition: CollectionDefinition,
  property: PropertyDefinition,
): RowAccess {
  return reachOf(reader, definition, property).access;
}

export function scopeFor(
  definition: CollectionDefinition,
  collectionId: string,
  actor: Principal,
  at: Date,
  targets: ReadonlyMap<string, Target> = new Map(),
): Scope {
  const readable = readableAreas(actor, at);
  const areas = readable.kind === 'all' ? 'all' : readable.areas;
  const reached = definition.properties.map(
    (property) => [property.key, reachOf({ actor, at, areas }, definition, property)] as const,
  );
  return {
    definition,
    collectionId,
    actor,
    at,
    today: formatDate(at),
    areas,
    access: new Map(reached.map(([key, reach]) => [key, reach.access])),
    grantingAreas: new Map(reached.map(([key, reach]) => [key, reach.areas])),
    targets,
  };
}

export function accessOf(scope: Scope, property: PropertyDefinition): RowAccess {
  return scope.access.get(property.key) ?? 'none';
}

function inAreas(column: SQL, areas: readonly JdArea[]): SQL {
  if (areas.length === 0) return sql`FALSE`;
  return sql`${column} IN (${sql.join(
    areas.map((area) => sql`${area}`),
    sql`, `,
  )})`;
}

export function areaClause(scope: Scope, column: SQL): SQL {
  if (scope.areas === 'all') return sql`TRUE`;
  return inAreas(column, scope.areas);
}

function rowArea(scope: Scope): SQL {
  const source = scope.definition.rowSource;
  if (source === 'pages') return sql`p.jd_area`;
  if (source === 'tasks') return sql`t.jd_area`;
  return sql`NULL::text`;
}

export function rowAreaGrants(scope: Scope, property: PropertyDefinition): SQL {
  return inAreas(rowArea(scope), scope.grantingAreas.get(property.key) ?? []);
}

export function readsOnRow(
  scope: Scope,
  property: PropertyDefinition,
  row: { readonly area: JdArea | null; readonly ownerId: string | null },
): boolean {
  const access = accessOf(scope, property);
  if (access === 'all') return true;
  if (access === 'own') return row.ownerId !== null && row.ownerId === scope.actor.personId;
  if (access !== 'by_row_area' || row.area === null) return false;
  return (scope.grantingAreas.get(property.key) ?? []).includes(row.area);
}

export function textArray(values: readonly string[]): SQL {
  if (values.length === 0) return sql`'{}'::text[]`;
  return sql`ARRAY[${sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  )}]::text[]`;
}

export function rowOwner(scope: Scope): SQL {
  return scope.definition.rowSource === 'people' ? sql`pe.id` : sql`NULL::uuid`;
}

export function rowId(scope: Scope): SQL {
  const source = scope.definition.rowSource;
  if (source === 'pages') return sql`p.id`;
  if (source === 'tasks') return sql`t.id`;
  return sql`pe.id`;
}
