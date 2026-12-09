import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import {
  INGEST_PAYLOAD_LIMIT_BYTES,
  ingestEnvelopeSchema,
  ingestSourceSchema,
  type IngestEnvelope,
  type IngestRefusal,
  type IngestSource,
} from '@uw/contracts';
import { boundedBodyText } from '@uw/core/body';
import { ingestPrincipal } from '@uw/core/principal';
import type { IngestDeps, IngestEnv } from './deps.ts';
import type { DeliveryLedger, LedgerHandle } from './deliveries/ledger.ts';
import type { BotTokenSource, SharedSecretSource, VerifiedDelivery, WebhookSource } from './env.ts';
import { webhookSources } from './sources/registry.ts';

const refusalStatus = new Map<IngestRefusal, ContentfulStatusCode>([
  ['unknown_source', 404],
  ['unsigned', 401],
  ['bad_signature', 401],
  ['malformed_delivery', 400],
  ['malformed_payload', 400],
  ['replayed', 409],
  ['source_not_configured', 503],
  ['replay_store_not_configured', 503],
  ['queue_not_configured', 503],
  ['enqueue_failed', 503],
  ['payload_too_large', 413],
  ['stale_delivery', 401],
]);

const WEBHOOK_BODY_LIMIT_BYTES = 25 * 1024 * 1024;

type Queue = NonNullable<IngestEnv['Bindings']['INGEST_QUEUE']>;

function cappedRawBody(request: Request): Promise<string | null> {
  return boundedBodyText(request, WEBHOOK_BODY_LIMIT_BYTES, new TextDecoder());
}

function parseJson(rawBody: string): { readonly value: unknown } | null {
  try {
    const value: unknown = JSON.parse(rawBody);
    return { value };
  } catch {
    return null;
  }
}

type Arrival = {
  readonly traceId: string;
  readonly source: IngestSource;
  readonly delivery: VerifiedDelivery;
};

function buildEnvelope(deps: IngestDeps, arrival: Arrival, rawBody: string, payload: unknown) {
  const { traceId, source, delivery } = arrival;
  const payloadTruncated =
    new TextEncoder().encode(rawBody).byteLength > INGEST_PAYLOAD_LIMIT_BYTES;
  return ingestEnvelopeSchema.safeParse({
    envelopeVersion: 1,
    traceId,
    source,
    deliveryId: delivery.deliveryId,
    event: delivery.event,
    receivedAt: deps.now().toISOString(),
    principal: ingestPrincipal(),
    payload: payloadTruncated ? null : payload,
    payloadTruncated,
  });
}

async function enqueue(
  ledger: DeliveryLedger,
  queue: Queue,
  envelope: IngestEnvelope,
): Promise<IngestRefusal | null> {
  if (!(await ledger.claim(envelope.source, envelope.deliveryId))) return 'replayed';
  try {
    await queue.send(envelope, { contentType: 'json' });
    return null;
  } catch {
    await ledger.release(envelope.source, envelope.deliveryId);
    return 'enqueue_failed';
  }
}

type Answer = { readonly answer: Readonly<Record<string, string>> };

type Checked = {
  readonly delivery: VerifiedDelivery;
  readonly rawBody: string;
  readonly payload: unknown;
  readonly answer: Answer | null;
};

type Verified = Checked & { readonly source: IngestSource };

function redacted(source: WebhookSource, value: unknown): unknown {
  return source.redact ? source.redact(value) : value;
}

function payloadFrom(source: SharedSecretSource, headers: Headers, rawBody: string) {
  return source.payloadOf ? { value: source.payloadOf(headers) } : parseJson(rawBody);
}

async function challengeAnswer(
  source: SharedSecretSource,
  headers: Headers,
  arrival: { readonly rawBody: string; readonly payload: unknown; readonly secret: string },
): Promise<Answer | null> {
  if (!source.challenge) return null;
  const answer = await source.challenge(headers, arrival.rawBody, arrival.payload, arrival.secret);
  return answer === null ? null : { answer };
}

async function botTokenDelivery(
  c: Context<IngestEnv>,
  source: BotTokenSource,
  handle: LedgerHandle | null,
): Promise<Checked | IngestRefusal> {
  const tokens = handle?.botTokens;
  if (tokens === undefined) return 'replay_store_not_configured';
  const rawBody = await cappedRawBody(c.req.raw);
  if (rawBody === null) return 'payload_too_large';
  const delivery = await source.verifyWith(rawBody, tokens);
  if (typeof delivery === 'string') return delivery;
  const parsed = parseJson(rawBody);
  if (!parsed) return 'malformed_payload';
  return { delivery, rawBody, payload: redacted(source, parsed.value), answer: null };
}

async function sharedSecretDelivery(
  c: Context<IngestEnv>,
  source: SharedSecretSource,
): Promise<Checked | IngestRefusal> {
  const secret = source.secret(c.env);
  if (!secret) return 'source_not_configured';
  const rawBody = await cappedRawBody(c.req.raw);
  if (rawBody === null) return 'payload_too_large';
  const headers = c.req.raw.headers;
  const delivery = await source.verify(headers, rawBody, secret);
  if (typeof delivery === 'string') return delivery;
  const parsed = payloadFrom(source, headers, rawBody);
  if (!parsed) return 'malformed_payload';
  const payload = redacted(source, parsed.value);
  const answer = await challengeAnswer(source, headers, { rawBody, payload, secret });
  return { delivery, rawBody, payload, answer };
}

async function verifiedDelivery(
  c: Context<IngestEnv>,
  handle: LedgerHandle | null,
): Promise<Verified | IngestRefusal> {
  const name = ingestSourceSchema.safeParse(c.req.param('source'));
  const source = name.success ? webhookSources.get(name.data) : undefined;
  if (!name.success || !source) return 'unknown_source';
  const checked =
    'verifyWith' in source
      ? await botTokenDelivery(c, source, handle)
      : await sharedSecretDelivery(c, source);
  return typeof checked === 'string' ? checked : { source: name.data, ...checked };
}

async function admit(
  c: Context<IngestEnv>,
  deps: IngestDeps,
  handle: LedgerHandle | null,
): Promise<IngestRefusal | Answer | null> {
  const verified = await verifiedDelivery(c, handle);
  if (typeof verified === 'string') return verified;
  if (verified.answer) return verified.answer;
  const ledger = handle?.ledger;
  if (!ledger) return 'replay_store_not_configured';
  const queue = c.env.INGEST_QUEUE;
  if (!queue) return 'queue_not_configured';
  const { source, delivery, rawBody, payload } = verified;
  const envelope = buildEnvelope(
    deps,
    { traceId: c.get('traceId'), source, delivery },
    rawBody,
    payload,
  );
  if (!envelope.success) return 'malformed_delivery';
  return enqueue(ledger, queue, envelope.data);
}

function acceptedFields(c: Context<IngestEnv>): Readonly<Record<string, boolean>> {
  const name = ingestSourceSchema.safeParse(c.req.param('source'));
  return (name.success ? webhookSources.get(name.data)?.accepted : undefined) ?? {};
}

export function receive(deps: IngestDeps) {
  return async (c: Context<IngestEnv>): Promise<Response> => {
    c.set('logger', c.get('logger').with({ principal: ingestPrincipal().identity }));
    const handle = deps.openLedger(c.env);
    try {
      const reason = await admit(c, deps, handle);
      if (reason === null) {
        c.set('outcome', 'accepted');
        return c.json({ ...acceptedFields(c), status: 'accepted' }, 202);
      }
      if (typeof reason === 'object') {
        c.set('outcome', 'answered');
        return c.json(reason.answer, 200);
      }
      c.set('outcome', reason);
      return c.json({ status: 'error', reason }, refusalStatus.get(reason) ?? 503);
    } finally {
      await handle?.release().catch(() => undefined);
    }
  };
}
