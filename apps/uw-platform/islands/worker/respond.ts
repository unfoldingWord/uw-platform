import { policyOf } from '@uw/ui/components/csp.ts';
import { inlineScripts } from '@uw/ui/components/inline-scripts.ts';

let hashes: Promise<readonly string[]> | null = null;

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return `'sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}'`;
}

export async function htmlResponse(html: string, host: string): Promise<Response> {
  hashes ??= Promise.all(inlineScripts.map(sha256));
  return new Response(html, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': policyOf(host, await hashes),
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'same-origin',
    },
  });
}

export function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}
