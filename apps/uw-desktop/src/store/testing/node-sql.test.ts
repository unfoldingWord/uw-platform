import { nodeSqlPort } from './node-sql.ts';
import { sqlPortContract } from './sql-port-contract.ts';
import { useDiskStores } from './disk.ts';

const { port, file } = useDiskStores();

sqlPortContract('the node:sqlite port in memory', async () => nodeSqlPort());
sqlPortContract('the node:sqlite port on disk', async () => port(file()));
