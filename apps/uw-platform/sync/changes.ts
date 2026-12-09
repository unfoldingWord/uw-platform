import { sql } from 'drizzle-orm';
import { syncTableSchema, type JdArea, type SyncTable } from '@uw/contracts';
import type { Executor } from '@uw/db/client';

const CHANGE_LIMIT = 500;

export type ChangePosition = { readonly tx: string; readonly seq: string };

export type ChangeFilter = {
  readonly held: readonly JdArea[];
  readonly readable: readonly JdArea[];
  readonly readableTables: readonly SyncTable[];
};

export type Change = { readonly table: SyncTable; readonly key: string };

export type ChangeRead = {
  readonly changes: readonly Change[];
  readonly position: ChangePosition;
  readonly full: boolean;
};

type ChangeRow = { tx: string; seq: string; table_name: string; row_key: string };

function textArray(values: readonly string[]) {
  return sql`ARRAY[${sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  )}]::text[]`;
}

function areaClause(filter: ChangeFilter) {
  const held =
    filter.held.length === 0 ? sql`FALSE` : sql`jd_area = ANY(${textArray(filter.held)})`;
  if (filter.readable.length === 0 || filter.readableTables.length === 0) {
    return sql`(jd_area IS NULL OR ${held})`;
  }
  const readable = sql`(table_name = ANY(${textArray(filter.readableTables)}) AND jd_area = ANY(${textArray(filter.readable)}))`;
  return sql`(jd_area IS NULL OR ${held} OR ${readable})`;
}

async function snapshotXmin(db: Executor): Promise<string> {
  const rows = await db.execute<{ xmin: string }>(
    sql`SELECT pg_snapshot_xmin(pg_current_snapshot())::text AS xmin`,
  );
  const [row] = [...rows];
  if (row === undefined) throw new Error('the snapshot query returns one row');
  return row.xmin;
}

export async function initialCursor(db: Executor): Promise<ChangePosition> {
  return { tx: await snapshotXmin(db), seq: '0' };
}

function positionAfter(after: ChangePosition, rows: readonly ChangeRow[], xmin: string) {
  const last = rows.at(-1);
  if (last !== undefined) return { tx: last.tx, seq: last.seq };
  return BigInt(xmin) > BigInt(after.tx) ? { tx: xmin, seq: '0' } : after;
}

export async function readChanges(
  db: Executor,
  after: ChangePosition,
  filter: ChangeFilter,
  limit: number = CHANGE_LIMIT,
): Promise<ChangeRead> {
  const xmin = await snapshotXmin(db);
  const found = await db.execute<ChangeRow>(sql`
    SELECT tx::text AS tx, seq::text AS seq, table_name, row_key
    FROM sync_changes
    WHERE tx < ${xmin}::xid8
      AND (tx, seq) > (${after.tx}::xid8, ${after.seq}::bigint)
      AND ${areaClause(filter)}
    ORDER BY tx, seq
    LIMIT ${limit}`);
  const rows = [...found];
  const changes = rows.map((row) => ({
    table: syncTableSchema.parse(row.table_name),
    key: row.row_key,
  }));
  return { changes, position: positionAfter(after, rows, xmin), full: rows.length >= limit };
}

export async function pruneChanges(db: Executor, before: Date): Promise<number> {
  const deleted = await db.execute<{ n: number }>(
    sql`WITH gone AS (DELETE FROM sync_changes WHERE changed_at < ${before.toISOString()}::timestamptz RETURNING 1) SELECT count(*)::int AS n FROM gone`,
  );
  return [...deleted][0]?.n ?? 0;
}
