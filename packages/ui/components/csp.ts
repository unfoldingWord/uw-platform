const plainHost = /^[A-Za-z0-9.:-]+$/;

export function policyOf(
  host: string,
  scriptHashes: readonly string[],
  styleNonce: string | null = null,
): string {
  const connect = plainHost.test(host) ? `'self' wss://${host}` : "'self'";
  return [
    "default-src 'none'",
    `script-src 'self' ${scriptHashes.join(' ')}`,
    styleNonce === null ? "style-src 'self'" : `style-src 'self' 'nonce-${styleNonce}'`,
    "img-src 'self'",
    "media-src 'self'",
    "font-src 'self'",
    `connect-src ${connect}`,
    "manifest-src 'self'",
    "worker-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}
