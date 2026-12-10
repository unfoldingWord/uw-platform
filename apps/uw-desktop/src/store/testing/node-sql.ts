import { DatabaseSync } from 'node:sqlite';
import type { SqlPort, SqlRow, SqlStatement, SqlValue } from '../sql-port.ts';

type SqlCall = { readonly kind: 'run' | 'all' | 'batch'; readonly sql: readonly string[] };

export type NodeSql = SqlPort & { readonly calls: SqlCall[]; close(): void };

function transact(database: DatabaseSync, statements: readonly SqlStatement[]): void {
  database.exec('BEGIN');
  try {
    for (const { sql, params } of statements) database.prepare(sql).run(...params);
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}

export function nodeSqlPort(path = ':memory:'): NodeSql {
  const database = new DatabaseSync(path);
  const calls: SqlCall[] = [];
  return {
    calls,
    run: async (sql: string, params: readonly SqlValue[]) => {
      calls.push({ kind: 'run', sql: [sql] });
      database.prepare(sql).run(...params);
    },
    all: async (sql: string, params: readonly SqlValue[]) => {
      calls.push({ kind: 'all', sql: [sql] });
      return database.prepare(sql).all(...params) as SqlRow[];
    },
    batch: async (statements: readonly SqlStatement[]) => {
      calls.push({ kind: 'batch', sql: statements.map((statement) => statement.sql) });
      transact(database, statements);
    },
    close: () => database.close(),
  };
}
