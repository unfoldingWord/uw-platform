import { refusalSchema, requestReplicaHoldCommandSchema } from '@uw/contracts';
import type { ReplicaStore } from '@uw/sync-client/store';
import { reasonText } from '@uw/ui/components/text.ts';
import { z } from 'zod';
import { HOLD_ENDPOINT } from './screens/paths.ts';

export type Outcome = { readonly text: string; readonly redraw?: boolean };

export type HoldDeps = {
  readonly store: ReplicaStore;
  readonly fetch: typeof fetch;
  readonly uuid: () => string;
};

const ASKED =
  'Asked. An admin of that area decides, and the area arrives with the next sync after they agree.';
const OFFLINE = 'This needs a connection. Try again when you are back online.';
const acceptedSchema = z.object({ status: z.literal('accepted') });

async function answerOf(response: Response): Promise<Outcome> {
  if (response.status === 401 || (response.status >= 300 && response.status < 400)) {
    return { text: 'Sign in again to ask.' };
  }
  const body: unknown = await response.json().catch(() => null);
  if (acceptedSchema.safeParse(body).success) return { text: ASKED };
  const refusal = refusalSchema.safeParse(body);
  return { text: reasonText(refusal.success ? refusal.data.reason : 'internal_error') };
}

function commandOf(fields: ReadonlyMap<string, string>, replicaId: string, requestId: string) {
  return requestReplicaHoldCommandSchema.safeParse({
    command: 'request_replica_hold',
    requestId,
    replicaId,
    area: fields.get('area'),
    reason: (fields.get('reason') ?? '').trim(),
  });
}

function send(deps: HoldDeps, body: unknown): Promise<Response | null> {
  const init = { method: 'POST', body: JSON.stringify(body) };
  return deps.fetch(`${HOLD_ENDPOINT}/request_replica_hold`, init).catch(() => null);
}

export async function requestHold(
  fields: ReadonlyMap<string, string>,
  deps: HoldDeps,
): Promise<Outcome> {
  if ((fields.get('reason') ?? '').trim() === '') {
    return { text: 'Say why this computer needs the area.' };
  }
  const replicaId = (await deps.store.getMeta())?.replicaId ?? null;
  if (replicaId === null) return { text: 'Sync this copy once before you ask.' };
  const command = commandOf(fields, replicaId, deps.uuid());
  if (!command.success) return { text: reasonText('malformed_command') };
  const sent = await send(deps, command.data);
  return sent === null ? { text: OFFLINE } : answerOf(sent);
}
