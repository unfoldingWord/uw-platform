import type { JdArea, SyncBoot, SyncTable } from '@uw/contracts';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import type { AnySource } from './source.ts';
import { bootOrder } from './sources/registry.ts';

const BOOT_LIMIT = 500;

export type Upserted = { readonly row: unknown; readonly area: JdArea };

export type Upserts = Map<SyncTable, Upserted[]>;

export type BootResult = { readonly upserts: Upserts; readonly boot: SyncBoot | null };

type Booting = {
  readonly db: Executor;
  readonly actor: Principal;
  readonly at: Date;
  readonly holds: ReadonlySet<JdArea>;
};

function applies(source: AnySource, boot: SyncBoot): boolean {
  return source.scope === 'readable' ? boot.readable : boot.areas.length > 0;
}

export function collect(upserts: Upserts, table: SyncTable, rows: readonly Upserted[]) {
  if (rows.length === 0) return;
  const kept = rows.map(({ row, area }) => ({ row, area }));
  upserts.set(table, [...(upserts.get(table) ?? []), ...kept]);
}

export function rowsOf(upserts: Upserts): Record<string, unknown[]> {
  return Object.fromEntries([...upserts].map(([table, rows]) => [table, rows.map((u) => u.row)]));
}

export async function bootStep(booting: Booting, boot: SyncBoot): Promise<BootResult> {
  const upserts: Upserts = new Map();
  const reader = { ...booting, areas: boot.areas };
  let budget = BOOT_LIMIT;
  let { source, after } = boot;
  while (budget > 0 && source < bootOrder.length) {
    const current = bootOrder.at(source);
    const page =
      current !== undefined && applies(current, boot)
        ? await current.boot(reader, { after, limit: budget })
        : { rows: [], next: null };
    if (current !== undefined) collect(upserts, current.table, page.rows);
    budget -= page.rows.length;
    if (page.next !== null) {
      after = page.next;
      continue;
    }
    source += 1;
    after = null;
  }
  const done = source >= bootOrder.length;
  return { upserts, boot: done ? null : { ...boot, source, after } };
}
