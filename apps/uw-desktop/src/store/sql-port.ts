export type SqlValue = string | number | null;
export type SqlRow = Readonly<Record<string, SqlValue>>;
export type SqlStatement = { readonly sql: string; readonly params: readonly SqlValue[] };

export interface SqlPort {
  run(sql: string, params: readonly SqlValue[]): Promise<void>;
  all(sql: string, params: readonly SqlValue[]): Promise<SqlRow[]>;
  batch(statements: readonly SqlStatement[]): Promise<void>;
}
