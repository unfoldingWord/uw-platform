import { describe, expect, it } from 'vitest';
import { tauriSqlPort } from './tauri-sql.ts';

function fakeInvoke(answer: unknown) {
  const calls: [string, unknown][] = [];
  const invoke = async (command: string, args: Record<string, unknown>) => {
    calls.push([command, args]);
    return answer;
  };
  return { invoke, calls };
}

describe('the SQL port over the desktop shell', () => {
  it('runs, reads and batches through the three shell commands', async () => {
    const { invoke, calls } = fakeInvoke([{ body: '{}', n: 1, gone: null }]);
    const port = tauriSqlPort(invoke);
    await port.run('DELETE FROM outbox WHERE id = ?', ['a']);
    expect(await port.all('SELECT body FROM outbox', [])).toEqual([
      { body: '{}', n: 1, gone: null },
    ]);
    await port.batch([{ sql: 'DELETE FROM outbox', params: [] }]);
    expect(calls).toEqual([
      ['sql_run', { sql: 'DELETE FROM outbox WHERE id = ?', params: ['a'] }],
      ['sql_all', { sql: 'SELECT body FROM outbox', params: [] }],
      ['sql_batch', { statements: [{ sql: 'DELETE FROM outbox', params: [] }] }],
    ]);
  });

  it('refuses rows the shell answers in a shape it does not know', async () => {
    const port = tauriSqlPort(fakeInvoke([{ body: { nested: true } }]).invoke);
    await expect(port.all('SELECT body FROM outbox', [])).rejects.toThrow();
  });
});
