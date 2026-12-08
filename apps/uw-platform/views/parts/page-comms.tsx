import type { Context } from 'hono';
import type { Child } from 'hono/jsx';
import type { Page } from '@uw/contracts';
import type { Executor } from '@uw/db/client';
import type { AppEnv } from '../../deps.ts';
import { zulipConfigOf } from '../../notify/zulip/config.ts';
import type { ScreenKernel } from './frame.tsx';
import { meetingParts } from './meeting-section.tsx';
import { topicLinkPart } from './topic-link.tsx';
import { transcriptParts, type TranscriptShown } from './transcript-body.tsx';

export type PageComms = {
  readonly commsSections: Child;
  readonly commsRail: Child;
  readonly commsBand: Child;
  readonly transcript: TranscriptShown | null;
};

export const noComms: PageComms = {
  commsSections: null,
  commsRail: null,
  commsBand: null,
  transcript: null,
};

const LINE = /^[1-9]\d{0,5}$/;

function lineParam(raw: string | undefined): number | null {
  return raw !== undefined && LINE.test(raw) ? Number(raw) : null;
}

export async function pageComms(
  c: Context<AppEnv>,
  db: Executor,
  screen: ScreenKernel,
  shown: { readonly page: Page; readonly canEdit: boolean },
): Promise<PageComms> {
  const { page } = shown;
  const topical = { pageId: page.id, jdArea: page.jdArea, canEdit: shown.canEdit };
  const [meeting, topic, transcript] = await Promise.all([
    meetingParts(db, screen, page),
    topicLinkPart(db, topical, zulipConfigOf(c.env)),
    transcriptParts(db, screen, page, lineParam(c.req.query('line'))),
  ]);
  return {
    commsSections: meeting?.sections ?? null,
    commsBand: meeting?.band ?? null,
    commsRail: (
      <>
        {meeting?.rail}
        {topic}
      </>
    ),
    transcript,
  };
}
