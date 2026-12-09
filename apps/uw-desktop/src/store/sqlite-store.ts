import { z } from 'zod';
import { type JdArea, type OutboxEntry, type SyncTable } from '@uw/contracts';
import { purgeRows } from '@uw/sync-client/purge';
import {
  byRecordedAt,
  emptyMeta,
  parseOutboxEntry,
  parseRow,
  replicaMetaSchema,
  rowIndexes,
  rowKeyOf,
  type IndexedRow,
  type ReplicaMeta,
  type ReplicaStore,
  type RowIndex,
  type RowOf,
} from '@uw/sync-client/store';
import { localSchemaVersion } from './schema-version.ts';
import type { SqlPort, SqlStatement, SqlValue } from './sql-port.ts';

const REPLICA = 'replica';
const SCHEMA = 'schema';

const statement = (sql: string, params: readonly SqlValue[] = []): SqlStatement => ({
  sql,
  params,
});

const createTables = [
  statement('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT'),
  statement(
    'CREATE TABLE IF NOT EXISTS replica_rows (tbl TEXT NOT NULL, key TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (tbl, key)) STRICT',
  ),
  statement('CREATE TABLE IF NOT EXISTS outbox (id TEXT PRIMARY KEY, body TEXT NOT NULL) STRICT'),
];

const clearMeta = statement('DELETE FROM meta WHERE key = ?', [REPLICA]);
const clearRows = statement('DELETE FROM replica_rows');
const clearOutbox = statement('DELETE FROM outbox');

const setMeta = (key: string, value: string): SqlStatement =>
  statement(
    'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    [key, value],
  );

const bodies = z
  .array(z.object({ body: z.string() }))
  .transform((rows) => rows.map((row) => row.body));
const values = z
  .array(z.object({ value: z.string() }))
  .transform((rows) => rows.map((row) => row.value));

const flagsSchema = z
  .object({ revoked: z.boolean().catch(false), signedOut: z.boolean().catch(false) })
  .catch({ revoked: false, signedOut: false });

function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function keptMeta(text: string | undefined): ReplicaMeta | null {
  if (text === undefined) return null;
  const flags = flagsSchema.parse(parsedJson(text));
  return flags.revoked || flags.signedOut ? { ...emptyMeta, ...flags } : null;
}

async function metaValue(port: SqlPort, key: string): Promise<string | undefined> {
  return values.parse(await port.all('SELECT value FROM meta WHERE key = ?', [key]))[0];
}

async function scrub(port: SqlPort): Promise<void> {
  await port.all('PRAGMA wal_checkpoint(TRUNCATE)', []);
}

function deletesOf(table: SyncTable, keys: readonly string[]): SqlStatement[] {
  return keys.map((key) =>
    statement('DELETE FROM replica_rows WHERE tbl = ? AND key = ?', [table, key]),
  );
}

function deferringDeletes(store: ReplicaStore, into: SqlStatement[]): ReplicaStore {
  const view = Object.create(store) as ReplicaStore;
  view.deleteRows = async (table, keys) => {
    into.push(...deletesOf(table, keys));
  };
  return view;
}

class SqliteStore implements ReplicaStore {
  constructor(private readonly port: SqlPort) {}

  private async bodiesOf(sql: string, params: readonly SqlValue[]): Promise<unknown[]> {
    return bodies.parse(await this.port.all(sql, params)).map(parsedJson);
  }

  async getMeta(): Promise<ReplicaMeta | null> {
    const found = await metaValue(this.port, REPLICA);
    return found === undefined ? null : replicaMetaSchema.parse(parsedJson(found));
  }

  async putMeta(meta: ReplicaMeta): Promise<void> {
    const parsed = replicaMetaSchema.parse(meta);
    await this.port.batch([setMeta(REPLICA, JSON.stringify(parsed))]);
  }

  async putRows<T extends SyncTable>(table: T, rows: readonly RowOf<T>[]): Promise<void> {
    const parsed = rows.map((row) => parseRow(table, row));
    if (parsed.length === 0) return;
    await this.port.batch(
      parsed.map((row) =>
        statement(
          'INSERT INTO replica_rows (tbl, key, body) VALUES (?, ?, ?) ON CONFLICT (tbl, key) DO UPDATE SET body = excluded.body',
          [table, rowKeyOf(row), JSON.stringify(row)],
        ),
      ),
    );
  }

  async deleteRows(table: SyncTable, keys: readonly string[]): Promise<void> {
    if (keys.length === 0) return;
    await this.port.batch(deletesOf(table, keys));
    await scrub(this.port);
  }

  async getRow<T extends SyncTable>(table: T, key: string): Promise<RowOf<T> | null> {
    const found = await this.bodiesOf('SELECT body FROM replica_rows WHERE tbl = ? AND key = ?', [
      table,
      key,
    ]);
    return found.length === 0 ? null : parseRow(table, found[0]);
  }

  async listRows<T extends SyncTable>(table: T): Promise<RowOf<T>[]> {
    const found = await this.bodiesOf('SELECT body FROM replica_rows WHERE tbl = ? ORDER BY key', [
      table,
    ]);
    return found.map((row) => parseRow(table, row));
  }

  async listByIndex<I extends RowIndex>(index: I, value: string): Promise<IndexedRow<I>[]> {
    const spec = rowIndexes.get(index);
    if (spec === undefined) return [];
    const found = await this.bodiesOf(
      'SELECT body FROM replica_rows WHERE tbl = ? AND json_extract(body, ?) = ? ORDER BY key',
      [spec.table, `$.${spec.field}`, value],
    );
    return found.map((row) => parseRow(spec.table, row)) as IndexedRow<I>[];
  }

  async purgeAreas(areas: readonly JdArea[]): Promise<void> {
    const deletes: SqlStatement[] = [];
    await purgeRows(deferringDeletes(this, deletes), areas);
    if (deletes.length > 0) await this.port.batch(deletes);
    await scrub(this.port);
  }

  async putOutbox(entry: OutboxEntry): Promise<void> {
    const parsed = parseOutboxEntry(entry);
    await this.port.batch([
      statement(
        'INSERT INTO outbox (id, body) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET body = excluded.body',
        [parsed.id, JSON.stringify(parsed)],
      ),
    ]);
  }

  async getOutbox(id: string): Promise<OutboxEntry | null> {
    const found = await this.bodiesOf('SELECT body FROM outbox WHERE id = ?', [id]);
    return found.length === 0 ? null : parseOutboxEntry(found[0]);
  }

  async listOutbox(): Promise<OutboxEntry[]> {
    const found = await this.bodiesOf('SELECT body FROM outbox', []);
    return found.map(parseOutboxEntry).sort(byRecordedAt);
  }

  async deleteOutbox(id: string): Promise<void> {
    await this.port.batch([statement('DELETE FROM outbox WHERE id = ?', [id])]);
  }

  async erase(): Promise<void> {
    await this.port.batch([clearMeta, clearRows, clearOutbox]);
    await scrub(this.port);
  }

  async eraseRowsKeepOutbox(): Promise<void> {
    await this.port.batch([clearMeta, clearRows]);
    await scrub(this.port);
  }
}

async function upgrade(port: SqlPort, version: string): Promise<void> {
  const kept = keptMeta(await metaValue(port, REPLICA));
  const restored = kept === null ? [] : [setMeta(REPLICA, JSON.stringify(kept))];
  await port.batch([clearMeta, clearRows, setMeta(SCHEMA, version), ...restored]);
  await scrub(port);
}

export async function openSqliteStore(
  port: SqlPort,
  version: string = localSchemaVersion,
): Promise<ReplicaStore> {
  await port.all('PRAGMA secure_delete = ON', []);
  await port.all('PRAGMA journal_mode = WAL', []);
  await port.batch(createTables);
  if ((await metaValue(port, SCHEMA)) !== version) await upgrade(port, version);
  return new SqliteStore(port);
}
