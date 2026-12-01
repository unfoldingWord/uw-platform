import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { ErrorReason } from '@uw/contracts';
import type { AppEnv } from '../deps.ts';
import { refuse } from './outcomes.ts';

const pdfReasons: readonly (readonly [ErrorReason, number])[] = [
  ['pdf_render_failed', 502],
  ['export_not_found', 404],
  ['export_not_ready', 409],
  ['binder_empty', 422],
  ['binder_too_large', 422],
  ['export_limit_reached', 429],
];

function refuser(reason: ErrorReason): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.get('/', (c) => refuse(c, reason));
  return app;
}

describe('#198 a PDF export refusal answers with the status its reason names', () => {
  it.each(pdfReasons)('#198 %s answers %i with the reason in the body', async (reason, status) => {
    const response = await refuser(reason).request('/');
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ status: 'error', reason });
  });
});

const measureReasons: readonly (readonly [ErrorReason, number])[] = [
  ['trial_required', 409],
  ['trial_unreadable', 409],
  ['measure_paused', 409],
  ['run_too_soon', 429],
];

describe('ADR 0036 a measure command refusal answers with the status its reason names', () => {
  it.each(measureReasons)('%s answers %i with the reason in the body', async (reason, status) => {
    const response = await refuser(reason).request('/');
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ status: 'error', reason });
  });
});

const storyReasons: readonly (readonly [ErrorReason, number])[] = [
  ['story_above_channel', 403],
  ['consent_required', 409],
  ['consent_not_started', 409],
  ['consent_expired', 409],
  ['consent_withdrawn', 409],
  ['photo_release_required', 409],
];

describe('#201 a story refusal answers with the status its reason names', () => {
  it.each(storyReasons)(
    '#201 %s answers %i with the reason in the body',
    async (reason, status) => {
      const response = await refuser(reason).request('/');
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({ status: 'error', reason });
    },
  );
});

const expressionReasons: readonly (readonly [ErrorReason, number])[] = [
  ['url_not_https', 422],
  ['program_not_found', 422],
  ['story_retired', 409],
  ['expression_not_found', 404],
  ['expression_exists', 409],
  ['expression_decided', 409],
];

describe('ADR 0041 a story expression refusal answers with the status its reason names', () => {
  it.each(expressionReasons)(
    'ADR 0041 %s answers %i with the reason in the body',
    async (reason, status) => {
      const response = await refuser(reason).request('/');
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({ status: 'error', reason });
    },
  );
});

const commsReasons: readonly (readonly [ErrorReason, number])[] = [
  ['meeting_not_found', 404],
  ['link_suggestion_not_found', 404],
  ['recording_not_found', 404],
  ['calendar_source_not_found', 404],
  ['link_suggestion_settled', 409],
  ['task_not_suggested', 409],
  ['topic_taken', 409],
  ['transcript_fixed', 409],
  ['recording_stored', 409],
  ['not_task_confirmer', 403],
  ['topic_not_linked', 422],
  ['channel_not_mapped', 422],
  ['calendar_not_watched', 422],
  ['assist_not_configured', 422],
  ['recording_too_large', 422],
  ['watch_paused', 422],
  ['sender_unknown', 422],
  ['capture_no_anchor', 422],
];

describe('#254 a comms refusal answers with the status its reason names', () => {
  it.each(commsReasons)(
    '#254 %s answers %i with the reason in the body',
    async (reason, status) => {
      const response = await refuser(reason).request('/');
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({ status: 'error', reason });
    },
  );
});
