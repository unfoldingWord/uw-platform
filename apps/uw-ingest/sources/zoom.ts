import {
  ZOOM_STALE_AFTER_SECONDS,
  zoomUrlValidationSchema,
  zoomWebhookSchema,
  type IngestRefusal,
  type ZoomWebhook,
} from '@uw/contracts';
import type { VerifiedDelivery, WebhookSource } from '../env.ts';
import { hmacSha256Hex, sameSecret } from './signing.ts';

const SIGNATURE_VERSION = 'v0';
const MS_PER_SECOND = 1000;
const EPOCH_SECONDS = /^\d{1,12}$/;
const credentialKeys: ReadonlySet<string> = new Set(['download_token', 'download_url']);

function parsedBody(rawBody: string): ZoomWebhook | null {
  try {
    const parsed = zoomWebhookSchema.safeParse(JSON.parse(rawBody));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function deliveryOf(webhook: ZoomWebhook): VerifiedDelivery {
  const subject =
    webhook.event === 'endpoint.url_validation'
      ? String(webhook.event_ts)
      : webhook.payload.object.uuid;
  return { deliveryId: `zoom:${webhook.event}:${subject}`, event: webhook.event };
}

function stale(seconds: number): boolean {
  return Math.abs(Date.now() / MS_PER_SECOND - seconds) > ZOOM_STALE_AFTER_SECONDS;
}

async function verifyZoom(
  headers: Headers,
  rawBody: string,
  secret: string,
): Promise<VerifiedDelivery | IngestRefusal> {
  const signature = headers.get('x-zm-signature');
  const timestamp = headers.get('x-zm-request-timestamp');
  if (signature === null || timestamp === null) return 'unsigned';
  const message = `${SIGNATURE_VERSION}:${timestamp}:${rawBody}`;
  const expected = `${SIGNATURE_VERSION}=${await hmacSha256Hex(secret, message)}`;
  if (!(await sameSecret(signature, expected))) return 'bad_signature';
  if (!EPOCH_SECONDS.test(timestamp)) return 'malformed_delivery';
  if (stale(Number(timestamp))) return 'stale_delivery';
  const webhook = parsedBody(rawBody);
  return webhook === null ? 'malformed_delivery' : deliveryOf(webhook);
}

function withoutCredentials(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutCredentials);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !credentialKeys.has(key))
      .map(([key, inner]) => [key, withoutCredentials(inner)]),
  );
}

function redactZoom(payload: unknown): unknown {
  const parsed = zoomWebhookSchema.safeParse(payload);
  return parsed.success ? withoutCredentials(parsed.data) : null;
}

async function answerUrlValidation(
  _headers: Headers,
  _rawBody: string,
  payload: unknown,
  secret: string,
): Promise<Readonly<Record<string, string>> | null> {
  const validation = zoomUrlValidationSchema.safeParse(payload);
  if (!validation.success) return null;
  const { plainToken } = validation.data.payload;
  return { plainToken, encryptedToken: await hmacSha256Hex(secret, plainToken) };
}

export const zoomSource: WebhookSource = {
  secret: (env) => env.ZOOM_WEBHOOK_SECRET,
  verify: verifyZoom,
  redact: redactZoom,
  challenge: answerUrlValidation,
};
