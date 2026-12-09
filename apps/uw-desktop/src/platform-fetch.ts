import type { Bridge, PlatformRequest } from './bridge.ts';

const bodiless = new Set([204, 205, 304]);

function pathOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return `${input.pathname}${input.search}`;
  return input.url;
}

function requestOf(input: RequestInfo | URL, init: RequestInit | undefined): PlatformRequest {
  const request = { method: init?.method ?? 'GET', path: pathOf(input) };
  return typeof init?.body === 'string' ? { ...request, body: init.body } : request;
}

export function bridgeFetch(bridge: Bridge): typeof fetch {
  return async (input, init) => {
    const reply = await bridge.platformFetch(requestOf(input, init)).catch((reason: unknown) => {
      throw new TypeError(`the platform could not be reached: ${String(reason)}`);
    });
    if (reply.status < 200 || reply.status > 599) {
      throw new TypeError(`the platform answered status ${reply.status}`);
    }
    const body = bodiless.has(reply.status) ? null : reply.body;
    return new Response(body, {
      status: reply.status,
      headers: { 'content-type': 'application/json' },
    });
  };
}
