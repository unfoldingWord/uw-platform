import { wrap, type IDBPDatabase } from 'idb';
import { syncTableSchema, type JdArea, type OutboxEntry, type SyncTable } from '@uw/contracts';
import { purgeRows } from './purge.ts';
import {
  byRecordedAt,
  ownerSchema,
  parseOutboxEntry,
  parseRow,
  replicaMetaSchema,
  retentionOf,
  retentionSchema,
  rowIndexes,
  type IndexedRow,
  type ReplicaMeta,
  type ReplicaStore,
  type Retention,
  type RowIndex,
  type RowOf,
} from './store.ts';

const VERSION = 1;
const META = 'meta';
const META_KEY = 'replica';
const OWNER_KEY = 'owner';
const RETENTION_KEY = 'retention';
const OUTBOX = 'outbox';
const rowStores: readonly string[] = syncTableSchema.options;

function keyPathOf(table: SyncTable): string {
  return table === 'jd_categories' ? 'code' : 'id';
}

function upgrade(database: IDBDatabase): void {
  database.createObjectStore(META);
  database.createObjectStore(OUTBOX, { keyPath: 'id' });
  const made = new Map<SyncTable, IDBObjectStore>();
  for (const table of syncTableSchema.options) {
    made.set(table, database.createObjectStore(table, { keyPath: keyPathOf(table) }));
  }
  for (const [index, spec] of rowIndexes) made.get(spec.table)?.createIndex(index, spec.field);
}

async function opened(factory: IDBFactory, name: string): Promise<IDBPDatabase> {
  const request = factory.open(name, VERSION);
  request.onupgradeneeded = () => upgrade(request.result);
  const database = await wrap(request);
  if (database === undefined) throw new Error('the replica database did not open');
  return database;
}

class IdbStore implements ReplicaStore {
  constructor(private readonly database: IDBPDatabase) {}

  async getMeta(): Promise<ReplicaMeta | null> {
    const found: unknown = await this.database.get(META, META_KEY);
    return found === undefined ? null : replicaMetaSchema.parse(found);
  }

  async putMeta(meta: ReplicaMeta): Promise<void> {
    const parsed = replicaMetaSchema.parse(meta);
    const retention = retentionOf(parsed);
    const transaction = this.database.transaction(META, 'readwrite');
    await Promise.all([
      transaction.store.put(parsed, META_KEY),
      ...(retention === null ? [] : [transaction.store.put(retention, RETENTION_KEY)]),
      transaction.done,
    ]);
  }

  async putRows<T extends SyncTable>(table: T, rows: readonly RowOf<T>[]): Promise<void> {
    const parsed = rows.map((row) => parseRow(table, row));
    const transaction = this.database.transaction(table, 'readwrite');
    await Promise.all([...parsed.map((row) => transaction.store.put(row)), transaction.done]);
  }

  async deleteRows(table: SyncTable, keys: readonly string[]): Promise<void> {
    const transaction = this.database.transaction(table, 'readwrite');
    await Promise.all([...keys.map((key) => transaction.store.delete(key)), transaction.done]);
  }

  async getRow<T extends SyncTable>(table: T, key: string): Promise<RowOf<T> | null> {
    const found: unknown = await this.database.get(table, key);
    return found === undefined ? null : parseRow(table, found);
  }

  async listRows<T extends SyncTable>(table: T): Promise<RowOf<T>[]> {
    const found: unknown[] = await this.database.getAll(table);
    return found.map((row) => parseRow(table, row));
  }

  async listByIndex<I extends RowIndex>(index: I, value: string): Promise<IndexedRow<I>[]> {
    const spec = rowIndexes.get(index);
    if (spec === undefined) return [];
    const found: unknown[] = await this.database.getAllFromIndex(spec.table, index, value);
    return found.map((row) => parseRow(spec.table, row)) as IndexedRow<I>[];
  }

  purgeAreas(areas: readonly JdArea[]): Promise<void> {
    return purgeRows(this, areas);
  }

  async putOutbox(entry: OutboxEntry): Promise<void> {
    await this.database.put(OUTBOX, parseOutboxEntry(entry));
  }

  async getOutbox(id: string): Promise<OutboxEntry | null> {
    const found: unknown = await this.database.get(OUTBOX, id);
    return found === undefined ? null : parseOutboxEntry(found);
  }

  async listOutbox(): Promise<OutboxEntry[]> {
    const found: unknown[] = await this.database.getAll(OUTBOX);
    return found.map(parseOutboxEntry).sort(byRecordedAt);
  }

  async deleteOutbox(id: string): Promise<void> {
    await this.database.delete(OUTBOX, id);
  }

  async getOwner(): Promise<string | null> {
    const found: unknown = await this.database.get(META, OWNER_KEY);
    return found === undefined ? null : ownerSchema.parse(found);
  }

  async putOwner(personId: string): Promise<void> {
    await this.database.put(META, ownerSchema.parse(personId), OWNER_KEY);
  }

  async getRetention(): Promise<Retention | null> {
    const found: unknown = await this.database.get(META, RETENTION_KEY);
    return found === undefined ? null : retentionSchema.parse(found);
  }

  private async clear(names: readonly string[], keepOwner: boolean): Promise<void> {
    const transaction = this.database.transaction([META, ...names], 'readwrite');
    const meta = transaction.objectStore(META);
    await Promise.all([
      ...names.map((name) => transaction.objectStore(name).clear()),
      keepOwner ? meta.delete(META_KEY) : meta.clear(),
      transaction.done,
    ]);
  }

  erase(): Promise<void> {
    return this.clear([OUTBOX, ...rowStores], false);
  }

  eraseRowsKeepOutbox(): Promise<void> {
    return this.clear(rowStores, true);
  }
}

export async function openIdbStore(
  factory: IDBFactory,
  name = 'uw-replica',
): Promise<ReplicaStore> {
  return new IdbStore(await opened(factory, name));
}
