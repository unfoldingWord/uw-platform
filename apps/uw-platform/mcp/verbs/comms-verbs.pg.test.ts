import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Database } from '@uw/db/client';
import { meetingLinkSuggestions, pageComments, pages, taskOrigins } from '@uw/db/schema';
import { seedMeeting } from '../../testing/assist-rig.ts';
import { personWith } from '../../testing/collections.ts';
import { measureApp } from '../../testing/measure-app.ts';
import { AREA, emailOf, rigOf, seedEntity } from '../../testing/meetings-rig.ts';
import { testServer, withAppDatabase } from '../../testing/postgres.ts';

async function scene(db: Database) {
  const rig = await rigOf(db);
  const reader = await personWith(db, 'rae', [
    { role: 'viewer', area: AREA },
    { role: 'editor', area: '20-29' },
  ]);
  const ruth = await seedEntity(db, 'program', 'Ruth translation');
  const seeded = await seedMeeting(db, rig.ana, [rig.ben]);
  const app = measureApp(db, {});
  const people = { ...rig, reader };
  const verb = async (who: keyof typeof people, name: string, args: Record<string, unknown>) =>
    app.verb(emailOf(people[who]), name, args);
  return { rig, ruth, verb, ...seeded };
}

async function agentLinkIsPending(db: Database): Promise<void> {
  const made = await scene(db);
  const args = {
    meetingPageId: made.meetingPageId,
    entityPageId: made.ruth,
    why: 'Named in the agenda.',
  };
  const reply = await made.verb('ana', 'suggest_meeting_link', args);
  expect(reply.body).toMatchObject({ state: 'pending' });
  const refused = await made.verb('ana', 'suggest_meeting_link', { ...args, confidenceBp: 10_000 });
  expect(refused.body).toMatchObject({ reason: 'malformed_command' });
  const rows = await db
    .select()
    .from(meetingLinkSuggestions)
    .where(eq(meetingLinkSuggestions.meetingPageId, made.meetingPageId));
  expect(rows.map((row) => [row.state, row.engine, row.decidedBy])).toEqual([
    ['pending', null, null],
  ]);
  const reader = await made.verb('reader', 'suggest_meeting_link', args);
  expect(reader.body).toMatchObject({ reason: 'not_permitted' });
}

async function readsTheMeeting(db: Database): Promise<void> {
  const made = await scene(db);
  const window = { from: '2026-11-01T00:00:00Z', to: '2026-12-01T00:00:00Z' };
  const listed = await made.verb('reader', 'list_meetings', window);
  expect(listed.body['meetings']).toEqual([
    expect.objectContaining({
      pageId: made.meetingPageId,
      transcriptPageId: made.transcriptPageId,
    }),
  ]);
  const read = await made.verb('reader', 'read_meeting', { pageId: made.meetingPageId });
  expect(read.body['meeting']).toMatchObject({ pageId: made.meetingPageId, jdArea: AREA });
  const lines = await made.verb('reader', 'read_transcript', {
    pageId: made.transcriptPageId,
    fromLine: 1,
    limit: 1,
  });
  expect(lines.body).toEqual({
    lines: [
      {
        n: 2,
        speaker: 'Ben Okafor',
        at: '00:01:10',
        text: 'I will send the Ruth budget by Friday.',
      },
    ],
    total: 3,
  });
  const missing = await made.verb('reader', 'read_meeting', { pageId: made.ruth });
  expect(missing.body).toMatchObject({ reason: 'meeting_not_found' });
}

async function agentTaskKeepsTheLine(db: Database): Promise<void> {
  const made = await scene(db);
  const args = {
    meetingPageId: made.meetingPageId,
    title: 'Send the Ruth budget',
    ownerPersonId: made.rig.ben.personId,
    line: 2,
    due: '2026-11-27',
  };
  const reply = await made.verb('ana', 'suggest_meeting_task', args);
  expect(reply.body).toMatchObject({ status: 'suggested' });
  const [origin] = await db
    .select()
    .from(taskOrigins)
    .where(eq(taskOrigins.meetingPageId, made.meetingPageId));
  expect(origin).toMatchObject({
    origin: 'agent',
    lineNo: 2,
    transcriptPageId: made.transcriptPageId,
    excerpt: 'Ben Okafor [00:01:10] I will send the Ruth budget by Friday.',
  });
  const offTheEnd = await made.verb('ana', 'suggest_meeting_task', { ...args, line: 99 });
  expect(offTheEnd.body).toMatchObject({ reason: 'invalid_value' });
}

async function intakeAndConversation(db: Database): Promise<void> {
  const made = await scene(db);
  const filed = await made.verb('ana', 'file_intake', {
    jdArea: AREA,
    kind: 'idea',
    title: 'A parking-lot idea',
    bodyMd: 'Try a shared glossary.',
    entityPageId: made.ruth,
  });
  expect(filed.body).toMatchObject({ status: 'suggested' });
  const [page] = await db
    .select()
    .from(pages)
    .where(eq(pages.id, String(filed.body['pageId'])));
  expect(page).toMatchObject({ type: 'intake', status: 'suggested' });
  expect(page?.frontmatter).toMatchObject({ kind: 'idea', filedVia: 'mcp', entity: made.ruth });
  const added = await made.verb('reader', 'add_to_conversation', {
    pageId: made.ruth,
    bodyMd: 'Agreed.',
  });
  const turnId = String(added.body['turnId']);
  const [turn] = await db.select().from(pageComments).where(eq(pageComments.id, turnId));
  expect(turn?.via).toBe('mcp');
  const read = await made.verb('reader', 'read_conversation', { pageId: made.ruth });
  expect(read.body).toMatchObject({
    turns: [{ id: turnId, via: 'mcp', bodyMd: 'Agreed.' }],
    next: null,
  });
}

describe.skipIf(!testServer)('#254 comms verbs', () => {
  it("an agent's suggest_meeting_link is always pending", () =>
    withAppDatabase(agentLinkIsPending));
  it('list_meetings, read_meeting and read_transcript read what the caller may read', () =>
    withAppDatabase(readsTheMeeting));
  it('suggest_meeting_task copies the excerpt from the transcript line', () =>
    withAppDatabase(agentTaskKeepsTheLine));
  it('file_intake lands suggested and a conversation turn is via mcp', () =>
    withAppDatabase(intakeAndConversation));
});
