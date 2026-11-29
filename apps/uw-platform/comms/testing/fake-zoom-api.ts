import type { ZoomConfig } from '../zoom/config.ts';
import { stallTimers } from './stall-timers.ts';
import { zoomApiJson } from './memory-zoom.ts';
import type { ZoomFailure, ZoomWorld, ZoomWorldMeeting } from './zoom-contract.ts';
import type { Timers } from '../../timers.ts';

export const fakeZoomConfig: ZoomConfig = {
  accountId: 'fixture-account',
  clientId: 'fixture-client',
  clientSecret: 'fixture-client-secret',
};

type ZoomCall = {
  readonly url: string;
  readonly method: string;
  readonly authorization: string;
  readonly body: string;
};

export type FakeZoomApi = {
  readonly fetcher: typeof fetch;
  readonly timers: Timers;
  readonly calls: readonly ZoomCall[];
  readonly tokensIssued: () => number;
  failNext(failure: ZoomFailure): void;
};

const recordingsPath = /^\/v2\/meetings\/([^/]+)\/recordings$/;
const downloadPath = /^\/rec\/download\/([^/]+)$/;

function uuidOf(segment: string): string | null {
  const once = decodeURIComponent(segment);
  if (once.includes('%')) return decodeURIComponent(once);
  return once.startsWith('/') || once.includes('//') ? null : once;
}

function tokenAnswer(call: ZoomCall, issued: number): Response {
  const basic = `Basic ${btoa(`${fakeZoomConfig.clientId}:${fakeZoomConfig.clientSecret}`)}`;
  const form = new URLSearchParams(call.body);
  const valid =
    call.method === 'POST' &&
    call.authorization === basic &&
    form.get('grant_type') === 'account_credentials' &&
    form.get('account_id') === fakeZoomConfig.accountId;
  if (!valid)
    return Response.json({ reason: 'Invalid client', error: 'invalid_client' }, { status: 401 });
  return Response.json({
    access_token: `fake-zoom-token-${issued}`,
    token_type: 'bearer',
    expires_in: 3599,
    scope: 'cloud_recording:read:list_recording_files:admin',
  });
}

function notFound(): Response {
  return Response.json({ code: 3301, message: 'This recording does not exist.' }, { status: 404 });
}

function apiAnswer(world: ZoomWorld, url: URL): Response {
  const listed = recordingsPath.exec(url.pathname);
  if (listed !== null) {
    const uuid = uuidOf(listed[1] ?? '');
    const meeting = world.meetings.find((candidate) => candidate.uuid === uuid);
    return meeting === undefined ? notFound() : Response.json(zoomApiJson(meeting));
  }
  const download = downloadPath.exec(url.pathname);
  const fileId = decodeURIComponent(download?.[1] ?? '');
  const file = world.meetings
    .flatMap((meeting: ZoomWorldMeeting) => meeting.files)
    .find((candidate) => candidate.fileId === fileId);
  if (file === undefined) return notFound();
  return new Response(Uint8Array.from(file.bytes), {
    headers: {
      'content-type': 'application/octet-stream',
      'content-length': String(file.bytes.byteLength),
    },
  });
}

function failed(failure: ZoomFailure, fire: () => void): Promise<Response> {
  if (failure === 'unreachable') return Promise.reject(new TypeError('network connection lost'));
  if (failure === 'garbage') return Promise.resolve(new Response('not json'));
  fire();
  return new Promise<Response>(() => undefined);
}

function callOf(input: RequestInfo | URL, init?: RequestInit): ZoomCall {
  const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  return {
    url: href,
    method: init?.method ?? 'GET',
    authorization: new Headers(init?.headers).get('authorization') ?? '',
    body: typeof init?.body === 'string' ? init.body : '',
  };
}

export function fakeZoomApi(world: ZoomWorld): FakeZoomApi {
  const calls: ZoomCall[] = [];
  const stall = stallTimers();
  let failure: ZoomFailure | null = null;
  let issued = 0;
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = callOf(input, init);
    calls.push(call);
    const next = failure;
    failure = null;
    if (next !== null) return failed(next, stall.fire);
    if (call.url === 'https://zoom.us/oauth/token') return tokenAnswer(call, ++issued);
    const bearer = /^Bearer fake-zoom-token-(\d+)$/.exec(call.authorization);
    if (bearer === null || Number(bearer[1]) > issued) {
      return Response.json({ code: 124, message: 'Invalid access token.' }, { status: 401 });
    }
    return apiAnswer(world, new URL(call.url));
  }) as typeof fetch;
  return {
    fetcher,
    timers: stall.timers,
    calls,
    tokensIssued: () => issued,
    failNext: (next) => {
      failure = next;
    },
  };
}
