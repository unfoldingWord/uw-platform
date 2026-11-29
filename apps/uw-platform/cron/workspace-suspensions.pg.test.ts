import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { exportPKCS8, generateKeyPair, type CryptoKey } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { createClient, type Database } from '@uw/db/client';
import { createMigratedDatabase, testServer } from '@uw/db/test-database';
import { seedGrant, seedPerson } from '@uw/db/test-seed';
import { createKernel } from '@uw/harness';
import { platformKernelSettings } from '../assistants/area.ts';
import { directMessagesOf } from '../assistants/direct-messages.ts';
import { fakeGoogle, type FakeGoogle } from '../assistants/google/testing/fake-google.ts';
import type { Bindings } from '../env.ts';
import { platformPorts } from '../kernel.ts';
import { allEvents } from '../testing/commands.ts';
import { personOn } from '../testing/kernel.ts';
import type { CronDeps } from './job.ts';
import { minuteJob } from './minute.ts';
import { workspaceSuspensionsJob } from './workspace-suspensions.ts';

type Line = Record<string, unknown>;

const ANA = '00000000-0000-4000-8000-0000000f2001';
const BOAZ = '00000000-0000-4000-8000-0000000f2002';
const adminSubject = 'platform-admin@unfoldingword.org';
const start = new Date();
let privateKey = '';
let publicKey: CryptoKey;

beforeAll(async () => {
  const pair = await generateKeyPair('RS256', { extractable: true });
  privateKey = await exportPKCS8(pair.privateKey);
  publicKey = pair.publicKey;
});

function googleOn(): FakeGoogle {
  const google = fakeGoogle();
  google.trust(publicKey);
  google.addUser(adminSubject);
  return google;
}

function workspaceEnv(connectionString: string): Bindings {
  return {
    HYPERDRIVE: { connectionString },
    GOOGLE_WORKSPACE_KEY: JSON.stringify({
      client_email: 'assistants@uw-platform.iam.gserviceaccount.com',
      private_key: privateKey,
    }),
    GOOGLE_WORKSPACE_DOMAIN: 'unfoldingword.org',
    GOOGLE_WORKSPACE_ADMIN_SUBJECT: adminSubject,
    GOOGLE_ASSISTANT_OU: '/Assistants',
  };
}

function depsAt(at: Date, send: typeof fetch, lines: Line[]): CronDeps {
  return {
    now: () => at,
    fetch: send,
    sink: (line) => lines.push(JSON.parse(line) as Line),
    newId: () => randomUUID(),
    commit: 'c',
    engines: { fetch: () => Promise.reject(new Error('no spend read here')) },
    directMessages: directMessagesOf,
  };
}

async function withDatabase(work: (db: Database, connectionString: string) => Promise<void>) {
  const database = await createMigratedDatabase(testServer ?? '');
  const db = createClient(database.connectionString);
  try {
    await work(db, database.connectionString);
  } finally {
    await db.$client.end();
    await database.drop();
  }
}

async function statusOf(db: Database, personId: string): Promise<string | undefined> {
  const rows = await db.execute<{ status: string }>(
    sql`SELECT status FROM people WHERE id = ${personId}`,
  );
  return rows[0]?.status;
}

async function anaWithAssistant(db: Database): Promise<string> {
  await seedPerson(db, { id: ANA, email: 'ana@unfoldingword.org' });
  await seedGrant(db, {
    id: randomUUID(),
    personId: ANA,
    role: 'viewer',
    scopeKind: 'jd_area',
    scopeArea: '30-39',
    grantedAt: new Date(start.getTime() - 86_400_000),
    expiresAt: null,
  });
  const ana = await personOn(db, ANA, 'ana@unfoldingword.org', start);
  const handle = { db, ping: async () => undefined, release: async () => undefined };
  const kernel = createKernel(
    { ...platformPorts(handle), clock: { now: () => start } },
    platformKernelSettings,
  );
  const caller = { actor: ana, traceId: randomUUID(), requestId: null };
  const on = await kernel.assistants.enable(caller, { harnessId: randomUUID(), name: 'barnabas' });
  if (on.status !== 'accepted') throw new Error(on.reason);
  return on.value.harnessId;
}

const swept = (lines: readonly Line[]) =>
  lines.filter((line) => line['step'] === 'workspace-suspensions');

async function deactivatesAndTurnsOff(db: Database, connectionString: string): Promise<void> {
  const harnessId = await anaWithAssistant(db);
  await seedPerson(db, { id: BOAZ, email: 'boaz@unfoldingword.org' });
  const google = googleOn();
  google.directory.add('ana@unfoldingword.org', [], '/Staff');
  google.directory.add('boaz@unfoldingword.org', [], '/Assistants');
  google.directory.add('silas@unfoldingword.org');
  google.directory.suspend('ana@unfoldingword.org');
  google.directory.suspend('boaz@unfoldingword.org');
  const env = workspaceEnv(connectionString);
  const lines: Line[] = [];
  const hour = new Date(start.getTime() + 60_000);
  await workspaceSuspensionsJob(env, depsAt(hour, google.fetch, lines));
  expect(await statusOf(db, ANA)).toBe('disabled');
  expect(await statusOf(db, BOAZ)).toBe('active');
  expect(swept(lines).map((line) => [line['outcome'], line['deactivated']])).toEqual([
    ['workspace_suspensions_swept', 1],
  ]);
  await minuteJob(env, depsAt(new Date(start.getTime() + 120_000), google.fetch, lines));
  const names = (await allEvents(db, harnessId)).map((event) => event.name);
  expect(names).toContain('assistant_disabled');
}

async function failsSafeOnAnIncompleteList(db: Database, connectionString: string): Promise<void> {
  await seedPerson(db, { id: ANA, email: 'ana@unfoldingword.org' });
  const google = googleOn();
  google.directory.add('ana@unfoldingword.org');
  google.directory.suspend('ana@unfoldingword.org');
  google.failNextAt('/admin/directory/v1/users', 503);
  const lines: Line[] = [];
  await workspaceSuspensionsJob(workspaceEnv(connectionString), depsAt(start, google.fetch, lines));
  expect(await statusOf(db, ANA)).toBe('active');
  expect(swept(lines).map((line) => [line['outcome'], line['failure']])).toEqual([
    ['directory_unavailable', 'unavailable'],
  ]);
}

async function namesAMissingWorkspace(db: Database, connectionString: string): Promise<void> {
  await seedPerson(db, { id: ANA, email: 'ana@unfoldingword.org' });
  const lines: Line[] = [];
  const refuse = () => Promise.reject(new Error('nothing may be called'));
  await workspaceSuspensionsJob({ HYPERDRIVE: { connectionString } }, depsAt(start, refuse, lines));
  expect(await statusOf(db, ANA)).toBe('active');
  expect(swept(lines).map((line) => line['outcome'])).toEqual(['workspace_not_configured']);
}

describe.skipIf(!testServer)(
  'PA-20 a person suspended in Google Workspace is deactivated hourly',
  () => {
    it('deactivates the suspended person, and the minute job then turns their assistant off', () =>
      withDatabase(deactivatesAndTurnsOff));

    it('deactivates nobody and records the failure when Google does not answer the whole list', () =>
      withDatabase(failsSafeOnAnIncompleteList));

    it('deactivates nobody and says so when Workspace is not configured', () =>
      withDatabase(namesAMissingWorkspace));
  },
);
