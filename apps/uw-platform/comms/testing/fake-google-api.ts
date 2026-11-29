import { exportPKCS8, generateKeyPair, jwtVerify, type JWTPayload } from 'jose';
import type { Timers } from '../../timers.ts';
import type { ServiceAccountKey } from '../calendar/config.ts';
import type { CalendarOutcome } from '../calendar/client.ts';
import { calendarService, type CalendarService } from './memory-calendar.ts';
import { stallTimers } from './stall-timers.ts';
import type { CalendarFailure, CalendarSubject, CalendarWorld } from './calendar-contract.ts';

export type GoogleKeyFixture = {
  readonly serviceAccount: ServiceAccountKey;
  readonly publicKey: CryptoKey;
};

let fixture: Promise<GoogleKeyFixture> | null = null;

export function googleKeyFixture(): Promise<GoogleKeyFixture> {
  fixture ??= (async () => {
    const pair = await generateKeyPair('RS256', { extractable: true });
    return {
      serviceAccount: {
        clientEmail: 'uw-calendar@uw-platform-test.iam.gserviceaccount.com',
        privateKey: await exportPKCS8(pair.privateKey),
      },
      publicKey: pair.publicKey,
    };
  })();
  return fixture;
}

type GoogleCall = {
  readonly url: URL;
  readonly method: string;
  readonly authorization: string;
  readonly body: string;
};

export type FakeGoogleApi = Omit<CalendarSubject, 'calendar'> & {
  readonly fetcher: typeof fetch;
  readonly timers: Timers;
  readonly calls: readonly GoogleCall[];
  readonly assertions: readonly JWTPayload[];
};

type Route = (call: GoogleCall, service: CalendarService) => Response;

const api = 'https://www.googleapis.com/calendar/v3';

function answerOf<T>(outcome: CalendarOutcome<T>, render: (value: T) => Response): Response {
  if (outcome.ok) return render(outcome.value);
  const status = outcome.reason === 'token_expired' ? 410 : 404;
  return Response.json({ error: { code: status, message: outcome.reason } }, { status });
}

function bodyOf(call: GoogleCall): Record<string, unknown> {
  const parsed: unknown = JSON.parse(call.body || '{}');
  return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
}

function watchRoute(calendarId: string): Route {
  return (call, service) => {
    const body = bodyOf(call);
    const expiration = typeof body.expiration === 'string' ? Number(body.expiration) : null;
    const expiresAt = expiration === null ? null : new Date(expiration);
    return answerOf(service.watch(calendarId, String(body.id), expiresAt), (channel) =>
      Response.json({
        kind: 'api#channel',
        id: channel.channelId,
        resourceId: channel.resourceId,
        resourceUri: `${api}/calendars/${encodeURIComponent(calendarId)}/events`,
        token: body.token,
        ...(expiresAt === null ? {} : { expiration: String(expiresAt.getTime()) }),
      }),
    );
  };
}

function insertRoute(calendarId: string): Route {
  return (insert, service) => {
    const body = bodyOf(insert);
    const id = typeof body.id === 'string' ? body.id : null;
    if (id !== null && service.event(calendarId, id).ok) {
      return Response.json({ error: { code: 409, message: 'duplicate' } }, { status: 409 });
    }
    return answerOf(service.insert(calendarId, body), (event) => Response.json(event));
  };
}

function eventsRoute(calendarId: string, suffix: string | undefined, method: string): Route {
  if (suffix === 'watch') return watchRoute(calendarId);
  if (suffix !== undefined) {
    const eventId = decodeURIComponent(suffix);
    return (_read, service) =>
      answerOf(service.event(calendarId, eventId), (event) => Response.json(event));
  }
  if (method === 'POST') return insertRoute(calendarId);
  return (list, service) => {
    const query = list.url.searchParams;
    const page = service.changes(calendarId, query.get('syncToken'), query.get('pageToken'));
    return answerOf(page, (value) => Response.json({ kind: 'calendar#events', ...value }));
  };
}

function eventsPathOf(
  path: string,
): { readonly calendarId: string; readonly suffix: string | undefined } | null {
  const [root, calendars, calendarId, events, suffix, ...rest] = path.split('/');
  const shaped = root === '' && calendars === 'calendars' && events === 'events';
  if (!shaped || calendarId === undefined || calendarId === '') return null;
  if (suffix === '' || rest.length > 0) return null;
  return { calendarId: decodeURIComponent(calendarId), suffix };
}

function routeOf(call: GoogleCall): Route | null {
  const path = call.url.href.slice(api.length).split('?')[0] ?? '';
  if (call.method === 'POST' && path === '/channels/stop') {
    return (stop, service) => {
      const body = bodyOf(stop);
      const outcome = service.stop(String(body.id), String(body.resourceId));
      return answerOf(outcome, () => new Response(null, { status: 204 }));
    };
  }
  const events = eventsPathOf(path);
  return events === null ? null : eventsRoute(events.calendarId, events.suffix, call.method);
}

async function tokenAnswer(
  call: GoogleCall,
  publicKey: CryptoKey,
  issued: number,
  at: Date,
): Promise<{ readonly answer: Response; readonly claims: JWTPayload | null }> {
  const form = new URLSearchParams(call.body);
  if (form.get('grant_type') !== 'urn:ietf:params:oauth:grant-type:jwt-bearer') {
    return {
      answer: Response.json({ error: 'unsupported_grant_type' }, { status: 400 }),
      claims: null,
    };
  }
  try {
    const { payload } = await jwtVerify(form.get('assertion') ?? '', publicKey, {
      algorithms: ['RS256'],
      audience: 'https://oauth2.googleapis.com/token',
      currentDate: at,
    });
    const answer = Response.json({
      access_token: `fake-google-token-${issued}`,
      expires_in: 3599,
      token_type: 'Bearer',
    });
    return { answer, claims: payload };
  } catch {
    return { answer: Response.json({ error: 'invalid_grant' }, { status: 400 }), claims: null };
  }
}

function failed(failure: CalendarFailure, fire: () => void): Promise<Response> {
  if (failure === 'unreachable') return Promise.reject(new TypeError('network connection lost'));
  if (failure === 'garbage') return Promise.resolve(new Response('not json'));
  fire();
  return new Promise<Response>(() => undefined);
}

function callOf(input: RequestInfo | URL, init?: RequestInit): GoogleCall {
  const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  return {
    url: new URL(href),
    method: init?.method ?? 'GET',
    authorization: new Headers(init?.headers).get('authorization') ?? '',
    body: typeof init?.body === 'string' ? init.body : '',
  };
}

export async function fakeGoogleApi(world: CalendarWorld, now: () => Date): Promise<FakeGoogleApi> {
  const { publicKey } = await googleKeyFixture();
  const service = calendarService(world);
  const stall = stallTimers();
  const calls: GoogleCall[] = [];
  const assertions: JWTPayload[] = [];
  let failure: CalendarFailure | null = null;
  let issued = 0;
  const answer = async (call: GoogleCall): Promise<Response> => {
    if (call.url.href === 'https://oauth2.googleapis.com/token') {
      const { answer: token, claims } = await tokenAnswer(call, publicKey, ++issued, now());
      if (claims !== null) assertions.push(claims);
      return token;
    }
    const bearer = /^Bearer fake-google-token-(\d+)$/.exec(call.authorization);
    const route = routeOf(call);
    if (bearer === null || Number(bearer[1]) > issued) return new Response(null, { status: 401 });
    return route === null ? new Response(null, { status: 404 }) : route(call, service);
  };
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = callOf(input, init);
    calls.push(call);
    const next = failure;
    const tokenCall = call.url.href === 'https://oauth2.googleapis.com/token';
    if (next === 'lost' && tokenCall) return answer(call);
    failure = null;
    if (next === null) return answer(call);
    if (next !== 'lost') return failed(next, stall.fire);
    await answer(call);
    throw new TypeError('network connection lost');
  }) as typeof fetch;
  return {
    fetcher,
    timers: stall.timers,
    calls,
    assertions,
    failNext: (next) => {
      failure = next;
    },
    expireSyncTokens: service.expireSyncTokens,
  };
}
