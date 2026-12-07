import { randomUUID } from 'node:crypto';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import type { Database } from '@uw/db/client';
import { addComment } from '../pages/comments.ts';
import { seedMeeting } from '../testing/assist-rig.ts';
import { emailOf, rigOf } from '../testing/meetings-rig.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { screenProblems } from '../testing/screen-checks.ts';
import { getHtml } from '../testing/views.ts';

function said(pageId: string, bodyMd: string) {
  return {
    command: 'comment_page' as const,
    requestId: randomUUID(),
    commentId: randomUUID(),
    pageId,
    bodyMd,
    quote: null,
  };
}

async function eachTurnShowsWhereItCameFrom(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const { meetingPageId } = await seedMeeting(db, rig.ana, [rig.ben]);
  const early = new Date('2026-11-20T10:42:00.000Z');
  const later = new Date('2026-11-20T11:05:00.000Z');
  const chat = { via: 'zulip' as const, zulipMessageId: 4242 };
  await addComment(db, rig.ben, said(meetingPageId, 'Can we add the audio idea?'), early, chat);
  await addComment(db, rig.ana, said(meetingPageId, 'Yes, it is on the agenda.'), later);
  const html = await getHtml(db, emailOf(rig.vic), `/pages/${meetingPageId}/comments`);
  expect(await screenProblems(html.text)).toEqual([]);
  const document = new JSDOM(html.text).window.document;
  const vias = [...document.querySelectorAll('[data-comment] [data-via]')].map(
    (chip) => chip.textContent,
  );
  expect(vias).toEqual(['Chat', 'Web']);
}

describe.skipIf(!testServer)('#254 page comments', () => {
  it('each turn on page comments shows a via chip: Chat, Web or MCP', () =>
    withAppDatabase(eachTurnShowsWhereItCameFrom));
});
