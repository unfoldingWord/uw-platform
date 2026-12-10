export type Answer =
  | { readonly kind: 'network' }
  | { readonly kind: 'signed_out' }
  | { readonly kind: 'answered'; readonly status: number; readonly body: unknown };

function signedOut(response: Response): boolean {
  return (
    response.type === 'opaqueredirect' ||
    response.status === 401 ||
    (response.status >= 300 && response.status < 400)
  );
}

async function bodyOf(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export async function postJson(send: typeof fetch, path: string, body: unknown): Promise<Answer> {
  let response: Response;
  try {
    response = await send(path, {
      method: 'POST',
      redirect: 'manual',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    return { kind: 'network' };
  }
  if (signedOut(response)) return { kind: 'signed_out' };
  return { kind: 'answered', status: response.status, body: await bodyOf(response) };
}
