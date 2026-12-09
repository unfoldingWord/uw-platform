import { z } from 'zod';
import { type JdArea, type OutboxEntry, type SyncTable } from '@uw/contracts';
import { purgeRows } from '@uw/sync-client/purge';
import {
  byRecordedAt,
  emptyMeta,
  ownerSchema,
  parseOutboxEntry,
  parseRow,
  replicaMetaSchema,
  retentionOf,
  retentionSchema,
  rowIndexes,
  rowKeyOf,
  type IndexedRow,
  type ReplicaMeta,
  type ReplicaStore,
  type Retention,
  type RowIndex,
  type RowOf,
} from '@uw/sync-client/store';
import { ownedFileSchema, type DesktopStore, type OwnedFile } from './owned-files.ts';
import { localSchemaVersion } from './schema-version.ts';
import type { SqlPort, SqlStatement, SqlValue } from './sql-port.ts';

const REPLICA = 'replica';
const SCHEMA = 'schema';
const OWNER = 'owner';
const RETENTION = 'retention';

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
  statement(
    'CREATE TABLE IF NOT EXISTS folder_files (path TEXT PRIMARY KEY, area TEXT NOT NULL, body TEXT NOT NULL) STRICT',
  ),
];

const clearMeta = statement('DELETE FROM meta WHERE key = ?', [REPLICA]);
const clearRows = statement('DELETE FROM replica_rows');
const clearOutbox = statement('DELETE FROM outbox');
const clearOwner = statement('DELETE FROM meta WHERE key = ?', [OWNER]);
const clearRetention = statement('DELETE FROM meta WHERE key = ?', [RETENTION]);
const TOMBSTONE =
  "UPDATE folder_files SET body = json_set(body, '$.version', NULL, '$.text', NULL, '$.next', NULL)";
const tombstoneAll = statement(TOMBSTONE);

function tombstoneAreas(areas: readonly JdArea[]): SqlStatement {
  return statement(`${TOMBSTONE} WHERE area IN (${areas.map(() => '?').join(', ')})`, areas);
}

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

const personSchema = z.object({ person: z.object({ id: ownerSchema }) });

function retentionKept(meta: Retention | null): SqlStatement[] {
  return meta === null ? [] : [setMeta(RETENTION, JSON.stringify(retentionSchema.parse(meta)))];
}

const metaRetention = z.object(retentionSchema.shape);

function retentionIn(text: string | undefined): Retention | null {
  const found = metaRetention.safeParse(text === undefined ? null : parsedJson(text));
  return found.success ? found.data : null;
}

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

function keptMeta(text: string | undefined, waiting: boolean): ReplicaMeta | null {
  const flags = flagsSchema.parse(text === undefined ? null : parsedJson(text));
  if (!flags.revoked && !flags.signedOut && !waiting) return null;
  return { ...emptyMeta, ...flags, checkOwner: waiting };
}

function personOf(text: string | undefined): string | null {
  const found = personSchema.safeParse(text === undefined ? null : parsedJson(text));
  return found.success ? found.data.person.id : null;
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

class SqliteStore implements DesktopStore {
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
    await this.port.batch([
      setMeta(REPLICA, JSON.stringify(parsed)),
      ...retentionKept(retentionOf(parsed)),
    ]);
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
    const all = areas.length === 0 ? deletes : [...deletes, tombstoneAreas(areas)];
    if (all.length > 0) await this.port.batch(all);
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

  async getOwner(): Promise<string | null> {
    const found = await metaValue(this.port, OWNER);
    return found === undefined ? null : ownerSchema.parse(found);
  }

  async putOwner(personId: string): Promise<void> {
    await this.port.batch([setMeta(OWNER, ownerSchema.parse(personId))]);
  }

  async getRetention(): Promise<Retention | null> {
    const found = await metaValue(this.port, RETENTION);
    return found === undefined ? null : retentionSchema.parse(parsedJson(found));
  }

  async erase(): Promise<void> {
    await this.port.batch([
      clearMeta,
      clearOwner,
      clearRetention,
      clearRows,
      clearOutbox,
      tombstoneAll,
    ]);
    await scrub(this.port);
  }

  async eraseRowsKeepOutbox(): Promise<void> {
    await this.port.batch([clearMeta, clearRows]);
    await scrub(this.port);
  }

  async listOwned(): Promise<OwnedFile[]> {
    const found = await this.bodiesOf('SELECT body FROM folder_files ORDER BY path', []);
    return found.flatMap((body) => {
      const owned = ownedFileSchema.safeParse(body);
      return owned.success ? [owned.data] : [];
    });
  }

  async putOwned(file: OwnedFile): Promise<void> {
    const parsed = ownedFileSchema.parse(file);
    await this.port.batch([
      statement(
        'INSERT INTO folder_files (path, area, body) VALUES (?, ?, ?) ON CONFLICT (path) DO UPDATE SET area = excluded.area, body = excluded.body',
        [parsed.path, parsed.area, JSON.stringify(parsed)],
      ),
    ]);
  }

  async dropOwned(paths: readonly string[]): Promise<void> {
    if (paths.length === 0) return;
    await this.port.batch(
      paths.map((path) => statement('DELETE FROM folder_files WHERE path = ?', [path])),
    );
    await scrub(this.port);
  }
}

async function ownerKept(port: SqlPort, meta: string | undefined): Promise<SqlStatement[]> {
  if ((await metaValue(port, OWNER)) !== undefined) return [];
  const owner = personOf(meta);
  return owner === null ? [] : [setMeta(OWNER, owner)];
}

async function upgrade(port: SqlPort, version: string): Promise<void> {
  const meta = await metaValue(port, REPLICA);
  const waiting = (await port.all('SELECT id FROM outbox LIMIT 1', [])).length > 0;
  const kept = keptMeta(meta, waiting);
  const restored = kept === null ? [] : [setMeta(REPLICA, JSON.stringify(kept))];
  const owner = await ownerKept(port, meta);
  const retention = retentionKept(retentionIn(meta));
  await port.batch([
    clearMeta,
    clearRows,
    setMeta(SCHEMA, version),
    ...owner,
    ...retention,
    ...restored,
  ]);
  await scrub(port);
}

export async function openSqliteStore(
  port: SqlPort,
  version: string = localSchemaVersion,
): Promise<DesktopStore> {
  await port.all('PRAGMA secure_delete = ON', []);
  await port.all('PRAGMA journal_mode = WAL', []);
  await port.batch(createTables);
  if ((await metaValue(port, SCHEMA)) !== version) await upgrade(port, version);
  return new SqliteStore(port);
}
