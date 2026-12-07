import { pgConstraint, pgErrorCode } from '@uw/db/errors';

const TRANSCRIPT = 'transcript';
const CHECK_VIOLATION = '23514';
const BODY_FIXED = 'pages_transcript_body_fixed';

export const transcriptFixed = {
  ok: false,
  reason: 'transcript_fixed',
  detail: {},
} as const;

export function isTranscript(type: string): boolean {
  return type === TRANSCRIPT;
}

export function refusedTranscriptChange(error: unknown): boolean {
  return pgErrorCode(error) === CHECK_VIOLATION && pgConstraint(error) === BODY_FIXED;
}
