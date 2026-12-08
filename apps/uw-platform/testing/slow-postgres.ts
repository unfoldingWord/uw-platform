import { connect, createServer, type AddressInfo, type Socket } from 'node:net';

export type SlowPostgres = { readonly url: string; close(): Promise<void> };

function relay(client: Socket, target: URL, replyDelayMs: number): void {
  const server = connect(Number(target.port || 5432), target.hostname);
  client.on('data', (chunk) => server.write(chunk));
  server.on('data', (chunk) => {
    setTimeout(() => client.write(chunk), replyDelayMs);
  });
  client.on('close', () => server.destroy());
  server.on('close', () => setTimeout(() => client.destroy(), replyDelayMs));
  client.on('error', () => server.destroy());
  server.on('error', () => client.destroy());
}

export async function slowPostgres(target: string, replyDelayMs: number): Promise<SlowPostgres> {
  const upstream = new URL(target);
  const sockets = new Set<Socket>();
  const proxy = createServer((client) => {
    sockets.add(client);
    client.on('close', () => sockets.delete(client));
    relay(client, upstream, replyDelayMs);
  });
  await new Promise<void>((done) => proxy.listen(0, '127.0.0.1', done));
  const via = new URL(target);
  via.hostname = '127.0.0.1';
  via.port = String((proxy.address() as AddressInfo).port);
  return {
    url: via.toString(),
    close: () =>
      new Promise<void>((done) => {
        for (const socket of sockets) socket.destroy();
        proxy.close(() => done());
      }),
  };
}
