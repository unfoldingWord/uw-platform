import {
  checkTaskItemCommandSchema,
  commentPageCommandSchema,
  commentTaskCommandSchema,
  createPageCommandSchema,
  createRowCommandSchema,
  setPropertyCommandSchema,
  updatePageCommandSchema,
  type OutboxBase,
  type OutboxEndpoint,
  type QueuedOutcome,
} from '@uw/contracts';
import { baseFor, recordCommand } from '@uw/sync-client/outbox';
import type { ReplicaStore } from '@uw/sync-client/store';
import { z } from 'zod';
import { mayKeepOffline } from './offline-eligible.ts';

export type QueueTarget = { readonly endpoint: OutboxEndpoint; readonly command: string };
export type NeedsConnection = { readonly status: 'needs_connection' };
export type PageSeen = Extract<OutboxBase, { kind: 'page_edit' }>;

const NEEDS_CONNECTION: NeedsConnection = { status: 'needs_connection' };

const commandSchemas: ReadonlyMap<string, z.ZodType> = new Map<string, z.ZodType>([
  ['create_page', createPageCommandSchema],
  ['update_page', updatePageCommandSchema],
  ['comment_page', commentPageCommandSchema],
  ['create_row', createRowCommandSchema],
  ['set_property', setPropertyCommandSchema],
  ['comment_task', commentTaskCommandSchema],
  ['check_task_item', checkTaskItemCommandSchema],
]);

const endpoints: ReadonlyMap<OutboxEndpoint, ReadonlySet<string>> = new Map([
  ['/api/pages/commands', new Set(['create_page', 'update_page', 'comment_page'])],
  [
    '/api/collections/commands',
    new Set(['create_row', 'set_property', 'comment_task', 'check_task_item']),
  ],
] as const);

export function queueTarget(pathname: string): QueueTarget | null {
  const cut = pathname.lastIndexOf('/');
  const endpoint = pathname.slice(0, cut);
  const command = pathname.slice(cut + 1);
  for (const [known, commands] of endpoints) {
    if (known === endpoint && commands.has(command)) return { endpoint: known, command };
  }
  return null;
}

const bodySchema = z.record(z.string(), z.json());

function parsedBody(command: string, text: string): Record<string, z.core.util.JSONType> | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const schema = commandSchemas.get(command);
  if (schema === undefined || !schema.safeParse(value).success) return null;
  const body = bodySchema.safeParse(value);
  return body.success ? body.data : null;
}

function seenMatches(seen: PageSeen, body: Readonly<Record<string, unknown>>): boolean {
  const read = new Map(Object.entries(body));
  return read.get('pageId') === seen.pageId && read.get('expectedVersion') === seen.version;
}

async function baseOf(
  store: ReplicaStore,
  command: string,
  body: Readonly<Record<string, unknown>>,
  seen: PageSeen | undefined,
): Promise<OutboxBase | null> {
  if (seen === undefined) return baseFor(store, command, body);
  return command === 'update_page' && seenMatches(seen, body) ? seen : null;
}

export async function queueCommand(
  store: ReplicaStore,
  target: QueueTarget,
  text: string,
  now: Date,
  seen?: PageSeen,
): Promise<QueuedOutcome | NeedsConnection | null> {
  const body = parsedBody(target.command, text);
  if (body === null) return null;
  if (!(await mayKeepOffline(store, target.command, body))) return NEEDS_CONNECTION;
  const base = await baseOf(store, target.command, body, seen);
  if (base === null) return NEEDS_CONNECTION;
  const entry = await recordCommand(store, {
    endpoint: target.endpoint,
    command: target.command,
    body,
    base,
    recordedAt: now.toISOString(),
  });
  return { status: 'queued', requestId: entry.id };
}
