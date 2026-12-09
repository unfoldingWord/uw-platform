import type { JdArea, SyncTable } from '@uw/contracts';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { collect, type Upserts } from './boot.ts';
import type { Change } from './changes.ts';
import { syncSources } from './sources/registry.ts';

export type Reread = {
  readonly upserts: Upserts;
  readonly deletes: readonly { readonly table: SyncTable; readonly key: string }[];
};

type Rereading = {
  readonly db: Executor;
  readonly actor: Principal;
  readonly at: Date;
  readonly areas: readonly JdArea[];
  readonly holds: ReadonlySet<JdArea>;
};

function keysByTable(changes: readonly Change[]): Map<SyncTable, string[]> {
  const grouped = new Map<SyncTable, string[]>();
  for (const change of changes) {
    const keys = grouped.get(change.table) ?? [];
    if (!keys.includes(change.key)) keys.push(change.key);
    grouped.set(change.table, keys);
  }
  return grouped;
}

export async function reread(reader: Rereading, changes: readonly Change[]): Promise<Reread> {
  const upserts: Upserts = new Map();
  const deletes: { table: SyncTable; key: string }[] = [];
  for (const [table, keys] of keysByTable(changes)) {
    const source = syncSources.get(table);
    const rows = source === undefined ? [] : await source.read(reader, keys);
    collect(upserts, table, rows);
    const found = new Set(rows.map((row) => row.key));
    deletes.push(...keys.filter((key) => !found.has(key)).map((key) => ({ table, key })));
  }
  return { upserts, deletes };
}
