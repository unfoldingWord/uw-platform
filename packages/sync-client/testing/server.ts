export type Call = { readonly path: string; readonly body: unknown; readonly redirect: string };
export type Answer =
  { readonly status: number; readonly json: unknown } | 'network' | 'redirect' | 'unauthorized';
export type Route = (path: string, body: unknown) => Answer;

function responseOf(answer: Exclude<Answer, 'network'>): Response {
  if (answer === 'redirect') {
    return new Response(null, { status: 302, headers: { location: 'https://access.example/' } });
  }
  if (answer === 'unauthorized') return new Response(null, { status: 401 });
  return new Response(JSON.stringify(answer.json), {
    status: answer.status,
    headers: { 'content-type': 'application/json' },
  });
}

export function fakeServer(route: Route): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const send = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = typeof input === 'string' ? input : input.toString();
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    calls.push({ path, body, redirect: init?.redirect ?? 'follow' });
    const answer = route(path, body);
    if (answer === 'network') return Promise.reject(new TypeError('Failed to fetch'));
    return Promise.resolve(responseOf(answer));
  };
  return { fetch: send as typeof fetch, calls };
}

export const accepted = (requestId: string): Answer => ({
  status: 200,
  json: { status: 'accepted', requestId },
});

export const refused = (reason: string, status = 409): Answer => ({
  status,
  json: { status: 'error', reason },
});
