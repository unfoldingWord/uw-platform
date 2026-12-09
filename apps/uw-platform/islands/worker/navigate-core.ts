import { SIGN_OUT_PATH } from '@uw/ui/components/sync-status.tsx';
import { queueTarget, type QueueTarget } from '@uw/offline-ui/command-core';

export const SIGN_IN_FLAG = 'uw-sign-in';

export type Fetched =
  | { readonly kind: 'page'; readonly response: Response }
  | { readonly kind: 'offline' }
  | { readonly kind: 'signed_out'; readonly response: Response };

export type Route =
  | { readonly kind: 'command'; readonly target: QueueTarget }
  | { readonly kind: 'navigate' }
  | { readonly kind: 'screen' }
  | { readonly kind: 'sign_out' };

export function isOfflineOnly(pathname: string): boolean {
  return pathname === '/offline' || pathname.startsWith('/offline/');
}

function navigation(url: URL): Route | null {
  if (url.pathname === SIGN_OUT_PATH) return { kind: 'sign_out' };
  if (url.searchParams.has(SIGN_IN_FLAG)) return null;
  return isOfflineOnly(url.pathname) ? { kind: 'screen' } : { kind: 'navigate' };
}

export function routeOf(method: string, mode: string, url: URL, origin: string): Route | null {
  if (url.origin !== origin) return null;
  if (method === 'POST' && mode !== 'navigate') {
    const target = queueTarget(url.pathname);
    return target === null ? null : { kind: 'command', target };
  }
  return method === 'GET' && mode === 'navigate' ? navigation(url) : null;
}

async function followedInside(
  origin: string,
  redirect: Response,
  probe: () => Promise<Response>,
): Promise<Fetched> {
  const followed = await probe().catch(() => null);
  if (followed === null || new URL(followed.url, origin).origin !== origin) {
    return { kind: 'signed_out', response: redirect };
  }
  return { kind: 'page', response: Response.redirect(followed.url, 303) };
}

export async function throughNetwork(
  origin: string,
  fetchPage: () => Promise<Response>,
  probe: () => Promise<Response>,
): Promise<Fetched> {
  const response = await fetchPage().catch(() => null);
  if (response === null) return { kind: 'offline' };
  if (response.type !== 'opaqueredirect') return { kind: 'page', response };
  return followedInside(origin, response, probe);
}
