import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createClient } from '../../../packages/db/client.ts';
import { testAdmin } from '../../../packages/db/test-admin.ts';
import { createApp } from '../../uw-platform/app.tsx';
import { systemClock } from '../../uw-platform/ports/clock.ts';
import { systemTimers } from '../../uw-platform/timers.ts';

type Before = { readonly path: string; readonly body: unknown };

const HOST = '127.0.0.1';
const PORT = 8787;
const env = { DEV_PRINCIPAL_EMAIL: testAdmin.email, OFFLINE_SYNC: 'on', ENVIRONMENT: 'local' };

function setting(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set`);
  return value;
}

const db = createClient(setting('E2E_DATABASE_URL'));
const app = createApp({
  openDatabase: () => ({ db, ping: async () => undefined, release: async () => undefined }),
  accessKeys: () => async () => {
    throw new Error('no access keys in the e2e');
  },
  newId: () => crypto.randomUUID(),
  sink: (line) => {
    if (line.includes('"error"')) console.error(line.slice(0, 2000));
  },
  clock: systemClock,
  timers: systemTimers,
  fetch: () => Promise.reject(new Error('no network in the e2e')),
});

async function bodyOf(request: IncomingMessage): Promise<Uint8Array<ArrayBuffer> | null> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk as Uint8Array));
  return chunks.length === 0 ? null : new Uint8Array(Buffer.concat(chunks));
}

function headersOf(request: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    for (const one of [value ?? []].flat()) headers.append(name, one);
  }
  return headers;
}

async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const method = request.method ?? 'GET';
  const body = method === 'GET' || method === 'HEAD' ? null : await bodyOf(request);
  const reply = await app.fetch(
    new Request(`http://${HOST}:${PORT}${request.url ?? '/'}`, {
      method,
      headers: headersOf(request),
      body,
    }),
    env,
  );
  const headers: [string, string][] = [];
  reply.headers.forEach((value, name) => headers.push([name, value]));
  response.writeHead(reply.status, headers);
  response.end(Buffer.from(await reply.arrayBuffer()));
}

async function runBefore(): Promise<void> {
  const before = JSON.parse(process.env['E2E_BEFORE'] ?? '[]') as Before[];
  for (const step of before) {
    const reply = await app.fetch(
      new Request(`http://${HOST}:${PORT}${step.path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(step.body),
      }),
      env,
    );
    if (reply.status !== 200) throw new Error(`${step.path} answered ${reply.status}`);
  }
}

await runBefore();
createServer((request, response) => {
  answer(request, response).catch((error: unknown) => {
    console.error(error);
    response.writeHead(500).end();
  });
}).listen(PORT, HOST, () => console.log('READY'));
