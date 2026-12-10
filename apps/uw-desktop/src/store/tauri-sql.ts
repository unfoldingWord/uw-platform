import { invoke as shellInvoke } from '@tauri-apps/api/core';
import { z } from 'zod';
import type { SqlPort, SqlRow, SqlStatement, SqlValue } from './sql-port.ts';

type Invoke = (command: string, args: Record<string, unknown>) => Promise<unknown>;

const rowsSchema = z.array(z.record(z.string(), z.union([z.string(), z.number(), z.null()])));

export function tauriSqlPort(invoke: Invoke = shellInvoke): SqlPort {
  return {
    run: async (sql: string, params: readonly SqlValue[]) => {
      await invoke('sql_run', { sql, params });
    },
    all: async (sql: string, params: readonly SqlValue[]): Promise<SqlRow[]> =>
      rowsSchema.parse(await invoke('sql_all', { sql, params })),
    batch: async (statements: readonly SqlStatement[]) => {
      await invoke('sql_batch', { statements });
    },
  };
}
