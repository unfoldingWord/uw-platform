import { z } from 'zod';
import { boundedCall, jsonOf, refusal, success, type OutboundDeps } from '../outbound/bounded.ts';
import type { ZoomConfig } from './config.ts';

const ZOOM_TOKEN_URL = 'https://zoom.us/oauth/token';

export type ZoomRefusal = 'refused' | 'unreachable' | 'not_found';

const tokenAnswer = z.object({ access_token: z.string().min(1).max(4000) });

export function statusRefusal(status: number): ZoomRefusal {
  if (status === 404) return 'not_found';
  return status >= 500 ? 'unreachable' : 'refused';
}

export function zoomAccessToken(config: ZoomConfig, deps: OutboundDeps) {
  const authorization = `Basic ${btoa(`${config.clientId}:${config.clientSecret}`)}`;
  const body = new URLSearchParams({
    grant_type: 'account_credentials',
    account_id: config.accountId,
  }).toString();
  return boundedCall<string, ZoomRefusal>(
    async (signal) => {
      const answer = await deps.fetcher(ZOOM_TOKEN_URL, {
        method: 'POST',
        headers: { authorization, 'content-type': 'application/x-www-form-urlencoded' },
        body,
        signal,
      });
      if (answer.status !== 200) return refusal(answer.status >= 500 ? 'unreachable' : 'refused');
      const parsed = await jsonOf(answer, tokenAnswer);
      return parsed === null ? refusal('refused') : success(parsed.access_token);
    },
    deps.timers,
    'unreachable',
  );
}
