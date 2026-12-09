import { Hono, type Context } from 'hono';
import {
  registerReplicaReplySchema,
  registerReplicaRequestSchema,
  replicaListReplySchema,
  revokeReplicaCommandSchema,
  syncPullReplySchema,
  syncPullRequestSchema,
} from '@uw/contracts';
import type { AppEnv } from '../deps.ts';
import { readJson } from '../http/commands.ts';
import { refuse, reply } from '../http/outcomes.ts';
import { pull } from './pull.ts';
import { listReplicas, registerReplica, revokeOne, type SyncCaller } from './register.ts';

function callerOf(c: Context<AppEnv>): SyncCaller | Response {
  if (c.env.OFFLINE_SYNC !== 'on') return refuse(c, 'not_wired');
  const database = c.get('database');
  if (database === null) return refuse(c, 'database_not_configured');
  const actor = c.get('principal');
  if (actor === null) return refuse(c, 'unauthenticated');
  if (actor.kind !== 'person' || actor.personId === null) return refuse(c, 'not_permitted');
  return { db: database.db, actor, personId: actor.personId, at: c.get('now') };
}

function sessionFrom(c: Context<AppEnv>): Date | null {
  const access = c.get('access');
  return access?.kind === 'person' ? access.issuedAt : null;
}

function accepted(c: Context<AppEnv>, body: unknown): Response {
  c.set('outcome', 'accepted');
  return c.json(body, 200);
}

async function handleRegister(c: Context<AppEnv>): Promise<Response> {
  const caller = callerOf(c);
  if (caller instanceof Response) return caller;
  const parsed = registerReplicaRequestSchema.safeParse(await readJson(c));
  if (!parsed.success) return refuse(c, 'malformed_command');
  const made = await registerReplica(caller, parsed.data, sessionFrom(c));
  if (typeof made === 'string') return refuse(c, made);
  return accepted(c, registerReplicaReplySchema.parse(made));
}

async function handleList(c: Context<AppEnv>): Promise<Response> {
  const caller = callerOf(c);
  if (caller instanceof Response) return caller;
  return accepted(c, replicaListReplySchema.parse(await listReplicas(caller)));
}

async function handlePull(c: Context<AppEnv>): Promise<Response> {
  const caller = callerOf(c);
  if (caller instanceof Response) return caller;
  const parsed = syncPullRequestSchema.safeParse(await readJson(c));
  if (!parsed.success) return refuse(c, 'malformed_command');
  const pulled = await pull(caller, parsed.data);
  if (!pulled.ok) return refuse(c, pulled.reason);
  return accepted(c, syncPullReplySchema.parse(pulled.reply));
}

async function handleRevoke(c: Context<AppEnv>): Promise<Response> {
  const caller = callerOf(c);
  if (caller instanceof Response) return caller;
  const parsed = revokeReplicaCommandSchema.safeParse(await readJson(c));
  if (!parsed.success) return refuse(c, 'malformed_command');
  const { requestId } = parsed.data;
  const refused = await revokeOne(caller, parsed.data);
  return reply(
    c,
    refused === null
      ? { status: 'accepted', requestId }
      : { status: 'error', requestId, reason: refused },
  );
}

export function syncRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.post('/replicas', handleRegister);
  routes.get('/replicas', handleList);
  routes.post('/pull', handlePull);
  routes.post('/commands/revoke_replica', handleRevoke);
  return routes;
}
