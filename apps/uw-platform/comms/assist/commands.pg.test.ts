import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Database } from '@uw/db/client';
import { meetingLinkSuggestions, meetings } from '@uw/db/schema';
import { testServer, withAppDatabase } from '../../testing/postgres.ts';
import { rigOf, seedEntity } from '../../testing/meetings-rig.ts';
import { decideLinkSuggestion, requestMeetingAssist, undoMeetingLink } from './commands.ts';
import { writeEntity } from '../meetings/store.ts';
import { proposeLink } from './links.ts';
import { relationTargetsOf } from '../../testing/assist-relations.ts';
import { seedCorrelator, seedMeeting } from '../../testing/assist-rig.ts';
import { agentOf } from '../../testing/kernel.ts';

type Started = { readonly id: string; readonly params: Record<string, unknown> };

function depsOf(db: Database, started: Started[] | null) {
  const assist =
    started === null ? null : { create: async (made: Started) => void started.push(made) };
  return { db, now: () => new Date(), traceId: crypto.randomUUID(), assist };
}

function request(meetingPageId: string) {
  return {
    command: 'request_meeting_assist' as const,
    requestId: crypto.randomUUID(),
    meetingPageId,
    want: 'both' as const,
  };
}

async function proposal(
  db: Database,
  meetingPageId: string,
  entityPageId: string,
  state: 'pending' | 'applied',
) {
  const made = await proposeLink(db, {
    id: crypto.randomUUID(),
    meetingPageId,
    entityPageId,
    confidenceBp: state === 'applied' ? 9000 : 6000,
    why: 'The program by name.',
    proposedBy: 'agent:correlator',
    engine: 'openrouter-messages',
    model: 'z-ai/glm-5.3-flash',
    state,
    requestId: crypto.randomUUID(),
    traceId: crypto.randomUUID(),
  });
  return made.suggestionId;
}

async function startsOnlyForAWriter(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const { meetingPageId } = await seedMeeting(db, rig.ana);
  const started: Started[] = [];
  expect(await requestMeetingAssist(depsOf(db, started), rig.ana, request(meetingPageId))).toEqual({
    ok: false,
    reason: 'assist_not_configured',
  });
  await seedCorrelator(db, rig.ada);
  expect(await requestMeetingAssist(depsOf(db, started), rig.vic, request(meetingPageId))).toEqual({
    ok: false,
    reason: 'not_permitted',
  });
  expect(await requestMeetingAssist(depsOf(db, null), rig.ana, request(meetingPageId))).toEqual({
    ok: false,
    reason: 'not_wired',
  });
  const asked = request(meetingPageId);
  const done = await requestMeetingAssist(depsOf(db, started), rig.ana, asked);
  expect(done).toMatchObject({ ok: true, id: asked.requestId });
  expect(started).toEqual([
    {
      id: asked.requestId,
      params: expect.objectContaining({
        meetingPageId,
        requesterId: rig.ana.personId,
        want: 'both',
      }),
    },
  ]);
}

async function startsForNoAgent(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const { meetingPageId } = await seedMeeting(db, rig.ana);
  await seedCorrelator(db, rig.ada);
  const started: Started[] = [];
  const agent = agentOf(rig.ana, 'laptop');
  expect(await requestMeetingAssist(depsOf(db, started), agent, request(meetingPageId))).toEqual({
    ok: false,
    reason: 'not_permitted',
  });
  expect(started).toEqual([]);
}

async function decidesOnce(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const ruth = await seedEntity(db, 'program', 'Ruth translation');
  const { meetingPageId } = await seedMeeting(db, rig.ana);
  const suggestionId = await proposal(db, meetingPageId, ruth, 'pending');
  const accept = {
    command: 'decide_link_suggestion' as const,
    requestId: crypto.randomUUID(),
    suggestionId,
    decision: 'accept' as const,
  };
  expect(await decideLinkSuggestion(depsOf(db, null), rig.vic, accept)).toEqual({
    ok: false,
    reason: 'not_permitted',
  });
  expect(await decideLinkSuggestion(depsOf(db, null), rig.ben, accept)).toMatchObject({
    ok: true,
    detail: 'accepted',
  });
  expect(await decideLinkSuggestion(depsOf(db, null), rig.ben, accept)).toEqual({
    ok: false,
    reason: 'link_suggestion_settled',
  });
  const [row] = await db
    .select()
    .from(meetingLinkSuggestions)
    .where(eq(meetingLinkSuggestions.id, suggestionId));
  expect(row).toMatchObject({ state: 'accepted', decidedBy: rig.ben.identity });
  expect(await relationTargetsOf(db, meetingPageId)).toEqual([ruth]);
}

async function undoesAnAppliedLink(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const ruth = await seedEntity(db, 'program', 'Ruth translation');
  const { meetingPageId } = await seedMeeting(db, rig.ana);
  const suggestionId = await proposal(db, meetingPageId, ruth, 'applied');
  await db.transaction((tx) =>
    writeEntity(tx, meetingPageId, { entityPageId: ruth, join: 'assisted' }),
  );
  const undo = {
    command: 'undo_meeting_link' as const,
    requestId: crypto.randomUUID(),
    suggestionId,
  };
  expect(await undoMeetingLink(depsOf(db, null), rig.ana, undo)).toMatchObject({
    ok: true,
    detail: 'undone',
  });
  expect(await undoMeetingLink(depsOf(db, null), rig.ana, undo)).toEqual({
    ok: false,
    reason: 'link_suggestion_settled',
  });
  expect(await relationTargetsOf(db, meetingPageId)).toEqual([]);
  const [meeting] = await db.select().from(meetings).where(eq(meetings.pageId, meetingPageId));
  expect(meeting?.entityJoin).toBe('none');
  const missing = { ...undo, suggestionId: crypto.randomUUID() };
  expect(await undoMeetingLink(depsOf(db, null), rig.ana, missing)).toEqual({
    ok: false,
    reason: 'link_suggestion_not_found',
  });
}

describe.skipIf(!testServer)('#254 assist commands', () => {
  it('request_meeting_assist starts the run only for a writer, with a correlator and a binding', () =>
    withAppDatabase(startsOnlyForAWriter));
  it('CM-24 delegated assist is not built: an agent acting for a writer starts no run', () =>
    withAppDatabase(startsForNoAgent));
  it('a person decides a pending link once, and a reader cannot', () =>
    withAppDatabase(decidesOnce));
  it('undo_meeting_link undoes an applied link and clears the entity', () =>
    withAppDatabase(undoesAnAppliedLink));
});
