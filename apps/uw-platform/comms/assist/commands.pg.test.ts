import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Database } from '@uw/db/client';
import { meetingLinkSuggestions, meetings } from '@uw/db/schema';
import { testServer, withAppDatabase } from '../../testing/postgres.ts';
import { rigOf, seedEntity } from '../../testing/meetings-rig.ts';
import { decideLinkSuggestion, requestMeetingAssist, undoMeetingLink } from './commands.ts';
import { lockedMeeting, writeEntity } from '../meetings/store.ts';
import { meetingCommands } from '../meetings/commands.ts';
import { lockWaiters } from '@uw/db/store';
import { proposeLink } from './links.ts';
import { relationTargetsOf } from '../../testing/assist-relations.ts';
import { seedCorrelator, seedMeeting } from '../../testing/assist-rig.ts';
import { agentOf } from '../../testing/kernel.ts';
import { joinDeps, ORIGIN } from '../../testing/meetings-rig.ts';
import type { Principal } from '@uw/contracts';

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
    writeEntity(tx, meetingPageId, { entityPageId: ruth, join: 'assisted', suggestionId }),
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

function undoOf(suggestionId: string) {
  return { command: 'undo_meeting_link' as const, requestId: crypto.randomUUID(), suggestionId };
}

async function appliedLink(db: Database, meetingPageId: string, entityPageId: string) {
  const suggestionId = await proposal(db, meetingPageId, entityPageId, 'applied');
  const entity = { entityPageId, join: 'assisted', suggestionId } as const;
  await db.transaction((tx) => writeEntity(tx, meetingPageId, entity));
  return suggestionId;
}

async function setEntity(db: Database, actor: Principal, meetingPageId: string, entity: string) {
  const run = meetingCommands.get('set_meeting_entity');
  if (run === undefined) throw new Error('set_meeting_entity is registered');
  const deps = { ...joinDeps(db), calendar: null, appOrigin: ORIGIN, watchToken: null };
  const fields = { meetingPageId, entityPageId: entity, applyToSeries: false };
  const command = { command: 'set_meeting_entity', requestId: crypto.randomUUID(), ...fields };
  return run({ ...deps, pushAddress: null, artifacts: null }, actor, command);
}

async function linkState(db: Database, meetingPageId: string, suggestionId: string) {
  const [meeting] = await db.select().from(meetings).where(eq(meetings.pageId, meetingPageId));
  const [row] = await db
    .select()
    .from(meetingLinkSuggestions)
    .where(eq(meetingLinkSuggestions.id, suggestionId));
  const targets = await relationTargetsOf(db, meetingPageId);
  return { targets, join: meeting?.entityJoin, state: row?.state };
}

const SETTLED = { ok: false, reason: 'link_suggestion_settled' };

async function refusesAfterAPersonSet(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const ruth = await seedEntity(db, 'program', 'Ruth translation');
  const { meetingPageId } = await seedMeeting(db, rig.ana);
  const applied = await appliedLink(db, meetingPageId, ruth);
  expect((await setEntity(db, rig.ben, meetingPageId, ruth)).ok).toBe(true);
  expect(await undoMeetingLink(depsOf(db, null), rig.ana, undoOf(applied))).toEqual(SETTLED);
  expect(await linkState(db, meetingPageId, applied)).toEqual({
    targets: [ruth],
    join: 'person',
    state: 'applied',
  });
}

async function refusesAfterALaterAccept(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const ruth = await seedEntity(db, 'program', 'Ruth translation');
  const { meetingPageId } = await seedMeeting(db, rig.ana);
  const waiting = await proposal(db, meetingPageId, ruth, 'pending');
  const applied = await appliedLink(db, meetingPageId, ruth);
  const accept = {
    command: 'decide_link_suggestion' as const,
    requestId: crypto.randomUUID(),
    suggestionId: waiting,
    decision: 'accept' as const,
  };
  expect(await decideLinkSuggestion(depsOf(db, null), rig.ben, accept)).toMatchObject({ ok: true });
  expect(await undoMeetingLink(depsOf(db, null), rig.ana, undoOf(applied))).toEqual(SETTLED);
  expect(await linkState(db, meetingPageId, applied)).toEqual({
    targets: [ruth],
    join: 'assisted',
    state: 'applied',
  });
  expect(await undoMeetingLink(depsOf(db, null), rig.ana, undoOf(waiting))).toEqual(SETTLED);
}

async function undoWaiting(db: Database): Promise<void> {
  for (let waited = 0; waited < 3_000; waited += 20) {
    if ((await lockWaiters(db)) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  expect.fail('the undo never waited on the meeting lock');
}

async function refusesAfterAConcurrentChange(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const ruth = await seedEntity(db, 'program', 'Ruth translation');
  const { meetingPageId } = await seedMeeting(db, rig.ana);
  const applied = await appliedLink(db, meetingPageId, ruth);
  const undone = await db.transaction(async (tx) => {
    await lockedMeeting(tx, meetingPageId);
    await writeEntity(tx, meetingPageId, { entityPageId: ruth, join: 'person' });
    const waiting = undoMeetingLink(depsOf(db, null), rig.ana, undoOf(applied));
    await undoWaiting(db);
    return { waiting };
  });
  expect(await undone.waiting).toEqual(SETTLED);
  expect(await linkState(db, meetingPageId, applied)).toEqual({
    targets: [ruth],
    join: 'person',
    state: 'applied',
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
  it('undo_meeting_link refuses once a person has set the meeting entity since the run applied it', () =>
    withAppDatabase(refusesAfterAPersonSet));
  it('undo_meeting_link refuses after a later accepted suggestion for the same entity', () =>
    withAppDatabase(refusesAfterALaterAccept));
  it('undo_meeting_link waits on the meeting lock and refuses after a concurrent person change', () =>
    withAppDatabase(refusesAfterAConcurrentChange));
});
