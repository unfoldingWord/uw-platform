import type { JdArea, SyncRows, SyncTable } from '@uw/contracts';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';

type SyncRowOf<T extends SyncTable> = NonNullable<SyncRows[T]>[number];

export type Keyed<T extends SyncTable> = {
  readonly key: string;
  readonly row: SyncRowOf<T>;
  readonly area: JdArea;
};

export type BootPage<T extends SyncTable> = {
  readonly rows: readonly Keyed<T>[];
  readonly next: string | null;
};

export type SyncReader = {
  readonly db: Executor;
  readonly actor: Principal;
  readonly at: Date;
  readonly areas: readonly JdArea[];
  readonly holds: ReadonlySet<JdArea>;
};

type BootStep = { readonly after: string | null; readonly limit: number };

export type SyncSource<T extends SyncTable> = {
  readonly table: T;
  readonly eligibility: 'sync' | 'cache_readonly';
  readonly scope: 'interest' | 'readable';
  readonly read: (reader: SyncReader, keys: readonly string[]) => Promise<readonly Keyed<T>[]>;
  readonly boot: (reader: SyncReader, step: BootStep) => Promise<BootPage<T>>;
};

export type AnySource = { [T in SyncTable]: SyncSource<T> }[SyncTable];

export function pageOf<T extends SyncTable>(rows: readonly Keyed<T>[], limit: number): BootPage<T> {
  const last = rows.at(-1);
  return { rows, next: rows.length >= limit && last !== undefined ? last.key : null };
}
