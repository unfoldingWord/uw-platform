import type { IngestEnvelope, IngestRefusal } from '@uw/contracts';
import type { SecretSources } from '@uw/core/platform-secrets';
import type { BotTokens } from './deliveries/bot-tokens.ts';

export type QueueSendOptions = { readonly contentType: 'json' };

export type IngestBindings = {
  COMMIT_SHA?: string;
  GITHUB_WEBHOOK_SECRET?: string;
  GOOGLE_CALENDAR_CHANNEL_TOKEN?: string;
  HYPERDRIVE?: { readonly connectionString: string };
  INGEST_QUEUE?: { send(body: IngestEnvelope, options?: QueueSendOptions): Promise<void> };
  SECRET_SOURCES?: SecretSources;
  ZULIP_WEBHOOK_TOKEN?: string;
  ZOOM_WEBHOOK_SECRET?: string;
};

export type VerifiedDelivery = { readonly deliveryId: string; readonly event: string };

type SourceShape = {
  redact?(payload: unknown): unknown;
  readonly accepted?: Readonly<Record<string, boolean>>;
};

export type SharedSecretSource = SourceShape & {
  secret(env: IngestBindings): string | undefined;
  verify(
    headers: Headers,
    rawBody: string,
    secret: string,
  ): Promise<VerifiedDelivery | IngestRefusal>;
  payloadOf?(headers: Headers): unknown;
  challenge?(
    headers: Headers,
    rawBody: string,
    payload: unknown,
    secret: string,
  ): Promise<Readonly<Record<string, string>> | null>;
};

export type BotTokenSource = SourceShape & {
  verifyWith(rawBody: string, tokens: BotTokens): Promise<VerifiedDelivery | IngestRefusal>;
};

export type WebhookSource = SharedSecretSource | BotTokenSource;

const UNKNOWN_COMMIT = 'unknown';

export function commitOf(env: IngestBindings): string {
  return env.COMMIT_SHA ?? UNKNOWN_COMMIT;
}
