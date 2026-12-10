import type { Context, MiddlewareHandler } from 'hono';
import {
  STRICT_TRANSPORT_SECURITY,
  STRICT_TRANSPORT_SECURITY_HEADER,
} from '@uw/core/transport-security';
import { policyOf } from '@uw/ui/components/csp.ts';
import { inlineScripts } from '@uw/ui/components/inline-scripts.ts';
import type { AppEnv } from '../deps.ts';

const SWITCHING_PROTOCOLS = 101;

let hashes: Promise<readonly string[]> | null = null;

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return `'sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}'`;
}

export async function contentSecurityPolicy(
  host: string,
  styleNonce: string | null = null,
): Promise<string> {
  hashes ??= Promise.all(inlineScripts.map(sha256));
  return policyOf(host, await hashes, styleNonce);
}

export function securityHeaders(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    await next();
    if (c.res.status === SWITCHING_PROTOCOLS) return;
    const host = new URL(c.req.url).host;
    c.header(
      'content-security-policy',
      await contentSecurityPolicy(host, c.get('styleNonce') ?? null),
    );
    c.header('x-content-type-options', 'nosniff');
    c.header('referrer-policy', 'same-origin');
    c.header(STRICT_TRANSPORT_SECURITY_HEADER, STRICT_TRANSPORT_SECURITY);
  };
}

export function styleNonceFor(c: Context<AppEnv>): string {
  const minted = c.get('styleNonce');
  if (minted !== undefined) return minted;
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  c.set('styleNonce', nonce);
  return nonce;
}
