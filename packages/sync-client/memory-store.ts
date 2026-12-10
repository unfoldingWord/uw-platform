import type { JdArea, OutboxEntry, SyncTable } from '@uw/contracts';
import { purgeRows } from './purge.ts';
import {
  byRecordedAt,
  fieldOf,
  ownerSchema,
  parseOutboxEntry,
  parseRow,
  replicaMetaSchema,
  retentionOf,
  rowIndexes,
  rowKeyOf,
  type AnyRow,
  type IndexedRow,
  type ReplicaMeta,
  type ReplicaStore,
  type Retention,
  type RowIndex,
  type RowOf,
} from './store.ts';

class MemoryStore implements ReplicaStore {
  private meta: ReplicaMeta | null = null;
  private owner: string | null = null;
  private retention: Retention | null = null;
  private readonly tables = new Map<SyncTable, Map<string, AnyRow>>();
  private readonly outbox = new Map<string, OutboxEntry>();

  private table(table: SyncTable): Map<string, AnyRow> {
    const found = this.tables.get(table);
    if (found !== undefined) return found;
    const made = new Map<string, AnyRow>();
    this.tables.set(table, made);
    return made;
  }

  getMeta(): Promise<ReplicaMeta | null> {
    return Promise.resolve(this.meta === null ? null : structuredClone(this.meta));
  }

  async putMeta(meta: ReplicaMeta): Promise<void> {
    this.meta = replicaMetaSchema.parse(structuredClone(meta));
    this.retention = retentionOf(this.meta) ?? this.retention;
  }

  async putRows<T extends SyncTable>(table: T, rows: readonly RowOf<T>[]): Promise<void> {
    const parsed = rows.map((row) => parseRow(table, structuredClone(row)));
    const held = this.table(table);
    for (const row of parsed) held.set(rowKeyOf(row), row);
  }

  async deleteRows(table: SyncTable, keys: readonly string[]): Promise<void> {
    const held = this.table(table);
    for (const key of keys) held.delete(key);
  }

  async getRow<T extends SyncTable>(table: T, key: string): Promise<RowOf<T> | null> {
    const row = this.table(table).get(key);
    return row === undefined ? null : parseRow(table, structuredClone(row));
  }

  async listRows<T extends SyncTable>(table: T): Promise<RowOf<T>[]> {
    return [...this.table(table).values()].map((row) => parseRow(table, structuredClone(row)));
  }

  async listByIndex<I extends RowIndex>(index: I, value: string): Promise<IndexedRow<I>[]> {
    const spec = rowIndexes.get(index);
    if (spec === undefined) return [];
    const rows = await this.listRows(spec.table);
    return rows.filter((row) => fieldOf(row, spec.field) === value) as IndexedRow<I>[];
  }

  purgeAreas(areas: readonly JdArea[]): Promise<void> {
    return purgeRows(this, areas);
  }

  async putOutbox(entry: OutboxEntry): Promise<void> {
    const parsed = parseOutboxEntry(structuredClone(entry));
    this.outbox.set(parsed.id, parsed);
  }

  async getOutbox(id: string): Promise<OutboxEntry | null> {
    const found = this.outbox.get(id);
    return found === undefined ? null : structuredClone(found);
  }

  async listOutbox(): Promise<OutboxEntry[]> {
    return [...this.outbox.values()].map((entry) => structuredClone(entry)).sort(byRecordedAt);
  }

  async deleteOutbox(id: string): Promise<void> {
    this.outbox.delete(id);
  }

  async getOwner(): Promise<string | null> {
    return this.owner;
  }

  async putOwner(personId: string): Promise<void> {
    this.owner = ownerSchema.parse(personId);
  }

  async getRetention(): Promise<Retention | null> {
    return this.retention === null ? null : { ...this.retention };
  }

  async erase(): Promise<void> {
    this.meta = null;
    this.owner = null;
    this.retention = null;
    this.tables.clear();
    this.outbox.clear();
  }

  async eraseRowsKeepOutbox(): Promise<void> {
    this.meta = null;
    this.tables.clear();
  }
}

export function memoryStore(): ReplicaStore {
  return new MemoryStore();
}
