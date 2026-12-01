import { importPKCS8, SignJWT } from 'jose';
import { z } from 'zod';
import { boundedCall, jsonOf, refusal, success, type OutboundDeps } from '../outbound/bounded.ts';
import type { ServiceAccountKey } from './config.ts';

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar';
const ASSERTION_SECONDS = 3600;

export type CalendarRefusal = 'refused' | 'unreachable' | 'token_expired';

export type CalendarDeps = OutboundDeps & { readonly now: () => Date };

const tokenAnswer = z.object({ access_token: z.string().min(1).max(4000) });

export async function serviceAssertion(key: ServiceAccountKey, at: Date): Promise<string | null> {
  const issuedAt = Math.floor(at.getTime() / 1000);
  try {
    const signing = await importPKCS8(key.privateKey.trim(), 'RS256');
    return await new SignJWT({ scope: CALENDAR_SCOPE })
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
      .setIssuer(key.clientEmail)
      .setAudience(GOOGLE_TOKEN_URL)
      .setIssuedAt(issuedAt)
      .setExpirationTime(issuedAt + ASSERTION_SECONDS)
      .sign(signing);
  } catch {
    return null;
  }
}

export async function googleAccessToken(key: ServiceAccountKey, deps: CalendarDeps) {
  const assertion = await serviceAssertion(key, deps.now());
  if (assertion === null) return refusal<CalendarRefusal>('refused');
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  }).toString();
  return boundedCall<string, CalendarRefusal>(
    async (signal) => {
      const answer = await deps.fetcher(GOOGLE_TOKEN_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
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
