const ELEMENT = 'element-6066-11e4-a52e-4f735466cecf';

type Reply = { readonly value: unknown };

export type Rect = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type Driver = {
  readonly run: <T>(script: string, ...args: unknown[]) => Promise<T>;
  readonly click: (selector: string) => Promise<void>;
  readonly type: (selector: string, text: string) => Promise<void>;
  readonly handles: () => Promise<readonly string[]>;
  readonly switchTo: (handle: string) => Promise<void>;
  readonly rect: () => Promise<Rect>;
  readonly close: () => Promise<void>;
};

function failure(value: unknown): string | null {
  if (typeof value !== 'object' || value === null || !('error' in value)) return null;
  const message = 'message' in value ? String(value.message) : '';
  return `${String(value.error)}: ${message}`;
}

async function call(url: string, method: string, body?: unknown): Promise<unknown> {
  const response = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? null : JSON.stringify(body),
  });
  const reply = (await response.json()) as Reply;
  const failed = failure(reply.value);
  if (failed !== null) throw new Error(`WebDriver ${method} ${url}: ${failed}`);
  return reply.value;
}

function elementId(value: unknown): string {
  if (typeof value === 'object' && value !== null && ELEMENT in value) {
    return String(value[ELEMENT]);
  }
  throw new Error(`WebDriver did not return an element: ${JSON.stringify(value)}`);
}

const STALE_TRIES = 5;

async function againIfStale(action: () => Promise<void>, tries = STALE_TRIES): Promise<void> {
  try {
    await action();
  } catch (error) {
    const stale = error instanceof Error && error.message.includes('stale element reference');
    if (!stale || tries <= 1) throw error;
    await new Promise((done) => setTimeout(done, 300));
    await againIfStale(action, tries - 1);
  }
}

export async function openSession(base: string, application: string): Promise<Driver> {
  const started = (await call(`${base}/session`, 'POST', {
    capabilities: { alwaysMatch: { 'tauri:options': { application } } },
  })) as { readonly sessionId: string };
  const session = `${base}/session/${started.sessionId}`;
  await call(`${session}/timeouts`, 'POST', { implicit: 20_000 });
  const find = async (selector: string) =>
    elementId(await call(`${session}/element`, 'POST', { using: 'css selector', value: selector }));
  const shown = async (selector: string) => {
    const found = await call(`${session}/elements`, 'POST', {
      using: 'css selector',
      value: selector,
    });
    for (const id of (found as unknown[]).map(elementId)) {
      if ((await call(`${session}/element/${id}/displayed`, 'GET')) === true) return id;
    }
    throw new Error(`Nothing shown matches ${selector}`);
  };
  return {
    run: async <T>(script: string, ...args: unknown[]) =>
      (await call(`${session}/execute/sync`, 'POST', { script, args })) as T,
    click: (selector) =>
      againIfStale(async () => {
        await call(`${session}/element/${await shown(selector)}/click`, 'POST', {});
      }),
    type: async (selector, text) => {
      const id = await find(selector);
      await call(`${session}/element/${id}/clear`, 'POST', {});
      await call(`${session}/element/${id}/value`, 'POST', { text });
    },
    handles: async () => (await call(`${session}/window/handles`, 'GET')) as string[],
    switchTo: async (handle) => {
      await call(`${session}/window`, 'POST', { handle });
    },
    rect: async () => (await call(`${session}/window/rect`, 'GET')) as Rect,
    close: async () => {
      await call(session, 'DELETE');
    },
  };
}
