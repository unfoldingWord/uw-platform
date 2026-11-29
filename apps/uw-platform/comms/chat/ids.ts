const VERSION = '8';
const VARIANTS = '89ab';

function hex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function variantOf(digit: string): string {
  return VARIANTS.charAt(Number.parseInt(digit, 16) % VARIANTS.length);
}

export async function messageUuid(messageId: number, purpose: string): Promise<string> {
  const text = new TextEncoder().encode(`zulip-message:${messageId}:${purpose}`);
  const d = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', text)));
  const variant = variantOf(d.charAt(16));
  return `${d.slice(0, 8)}-${d.slice(8, 12)}-${VERSION}${d.slice(13, 16)}-${variant}${d.slice(17, 20)}-${d.slice(20, 32)}`;
}
