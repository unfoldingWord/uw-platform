import { describe, expect, it } from 'vitest';
import type { SqlPort } from '../sql-port.ts';

type OpenPort = () => Promise<SqlPort>;

const table = 'CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL) STRICT';
const insert = (id: number, body: string) => ({
  sql: 'INSERT INTO notes (id, body) VALUES (?, ?)',
  params: [id, body],
});

export function sqlPortContract(name: string, open: OpenPort): void {
  describe(`${name} as a SQL port`, () => {
    it('reads back what a batch wrote, with string, number and null values', async () => {
      const port = await open();
      await port.run(table, []);
      await port.batch([insert(1, 'one'), insert(2, 'two')]);
      const rows = await port.all('SELECT id, body, NULL AS none FROM notes ORDER BY id', []);
      expect(rows).toEqual([
        { id: 1, body: 'one', none: null },
        { id: 2, body: 'two', none: null },
      ]);
    });

    it('commits nothing of a batch whose later statement fails in SQL', async () => {
      const port = await open();
      await port.run(table, []);
      await expect(
        port.batch([insert(1, 'one'), { sql: 'INSERT INTO missing (id) VALUES (1)', params: [] }]),
      ).rejects.toThrow();
      await expect(port.batch([insert(2, 'two'), insert(2, 'again')])).rejects.toThrow();
      expect(await port.all('SELECT id FROM notes', [])).toEqual([]);
    });

    it('keeps one connection, so a setting made once holds for later calls', async () => {
      const port = await open();
      await port.all('PRAGMA secure_delete = ON', []);
      await port.run(table, []);
      await port.batch([insert(1, 'one')]);
      expect(await port.all('PRAGMA secure_delete', [])).toEqual([{ secure_delete: 1 }]);
    });
  });
}
