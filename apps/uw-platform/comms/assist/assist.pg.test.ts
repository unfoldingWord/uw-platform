import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Database } from '@uw/db/client';
import { meetingLinkSuggestions, meetings, taskOrigins, tasks } from '@uw/db/schema';
import { testServer, withAppDatabase } from '../../testing/postgres.ts';
import { personWith } from '../../testing/collections.ts';
import { AREA, idOf, rigOf, seedEntity } from '../../testing/meetings-rig.ts';
import { relationTargetsOf } from '../../testing/assist-relations.ts';
import { runMeetingAssist } from './run.ts';
import {
  assistDeps,
  recordingStep,
  scriptedEngine,
  seedCorrelator,
  seedMeeting,
} from '../../testing/assist-rig.ts';

const OUTSIDE = '00000000-0000-4000-8000-00000000e999';

function linksReply(links: readonly object[]): string {
  return '```json\n' + JSON.stringify({ links, actions: [] }) + '\n```';
}

async function scene(db: Database) {
  const rig = await rigOf(db);
  const ruth = await seedEntity(db, 'program', 'Ruth translation');
  const budget = await seedEntity(db, 'project', 'Ruth budget');
  const review = await seedEntity(db, 'project', 'Ruth review');
  const seeded = await seedMeeting(db, rig.ana, [rig.ben]);
  await seedCorrelator(db, rig.ada);
  return { rig, ruth, budget, review, ...seeded };
}

function startOf(meetingPageId: string, requesterId: string, want: 'links' | 'tasks' | 'both') {
  return { meetingPageId, requesterId, want, requestId: crypto.randomUUID() };
}

async function noWriteNoStep(db: Database): Promise<void> {
  const made = await scene(db);
  const engine = scriptedEngine([]);
  const names: string[] = [];
  const start = startOf(made.meetingPageId, idOf(made.rig.vic), 'both');
  const ended = await runMeetingAssist(assistDeps(db, engine), start, recordingStep(names));
  expect(ended).toBe('not_permitted');
  expect(names).toEqual(['authority']);
  expect(engine.asked).toEqual([]);
}

async function thresholds(db: Database): Promise<void> {
  const made = await scene(db);
  const engine = scriptedEngine([
    linksReply([
      { entityPageId: made.ruth, confidenceBp: 9100, why: 'The Ruth program by name.' },
      { entityPageId: made.budget, confidenceBp: 6000, why: 'The budget came up.' },
      { entityPageId: made.review, confidenceBp: 4000, why: 'Mentioned once.' },
      { entityPageId: OUTSIDE, confidenceBp: 9900, why: 'Not a candidate.' },
    ]),
  ]);
  const start = startOf(made.meetingPageId, idOf(made.rig.ana), 'links');
  const ended = await runMeetingAssist(assistDeps(db, engine), start, recordingStep([]));
  expect(ended).toBe('finished');
  expect(engine.asked.map((request) => [request.persona, request.tools])).toEqual([
    ['agent:correlator', []],
  ]);
  const rows = await db
    .select()
    .from(meetingLinkSuggestions)
    .where(eq(meetingLinkSuggestions.meetingPageId, made.meetingPageId));
  const shown = rows.map((row) => [row.entityPageId, row.state, row.engine, row.why]);
  expect(shown.toSorted()).toEqual(
    [
      [made.ruth, 'applied', 'openrouter-messages', 'The Ruth program by name.'],
      [made.budget, 'pending', 'openrouter-messages', 'The budget came up.'],
    ].toSorted(),
  );
  expect(await relationTargetsOf(db, made.meetingPageId)).toEqual([made.ruth]);
  const [meeting] = await db.select().from(meetings).where(eq(meetings.pageId, made.meetingPageId));
  expect(meeting?.entityJoin).toBe('assisted');
}

async function actionsBecomeTasks(db: Database): Promise<void> {
  const made = await scene(db);
  const reply = JSON.stringify({
    links: [],
    actions: [
      { title: 'Send the Ruth budget', ownerName: 'Ben Okafor', line: 2, due: '2026-11-27' },
      { title: 'Invented line', ownerName: 'Ana Lima', line: 40, due: null },
    ],
  });
  const engine = scriptedEngine([reply]);
  const start = startOf(made.meetingPageId, idOf(made.rig.ana), 'tasks');
  expect(await runMeetingAssist(assistDeps(db, engine), start, recordingStep([]))).toBe('finished');
  const rows = await db
    .select({ task: tasks, origin: taskOrigins })
    .from(taskOrigins)
    .innerJoin(tasks, eq(tasks.id, taskOrigins.taskId))
    .where(eq(taskOrigins.meetingPageId, made.meetingPageId));
  expect(rows).toHaveLength(1);
  const [row] = rows;
  expect(row?.task).toMatchObject({ status: 'suggested', title: 'Send the Ruth budget' });
  expect(row?.task.assignees).toEqual([idOf(made.rig.ben)]);
  expect(row?.origin).toMatchObject({
    origin: 'meeting',
    transcriptPageId: made.transcriptPageId,
    lineNo: 2,
    excerpt: 'Ben Okafor [00:01:10] I will send the Ruth budget by Friday.',
    statedDue: '2026-11-27',
    recordedBy: made.rig.ana.identity,
  });
}

async function ownerOutsideAttendees(db: Database): Promise<void> {
  const made = await scene(db);
  const outsider = await personWith(db, 'zed', [{ role: 'editor', area: AREA }]);
  const reply = JSON.stringify({
    links: [],
    actions: [{ title: 'Call the funder', ownerName: 'zed', line: 1, due: null }],
  });
  const start = startOf(made.meetingPageId, idOf(made.rig.ana), 'tasks');
  await runMeetingAssist(assistDeps(db, scriptedEngine([reply])), start, recordingStep([]));
  const [row] = await db
    .select({ assignees: tasks.assignees })
    .from(taskOrigins)
    .innerJoin(tasks, eq(tasks.id, taskOrigins.taskId))
    .where(eq(taskOrigins.meetingPageId, made.meetingPageId));
  expect(row?.assignees).toEqual([]);
  expect(row?.assignees).not.toContain(idOf(outsider));
}

async function noCorrelator(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const { meetingPageId } = await seedMeeting(db, rig.ana);
  const engine = scriptedEngine([]);
  const start = startOf(meetingPageId, idOf(rig.ana), 'both');
  expect(await runMeetingAssist(assistDeps(db, engine), start, recordingStep([]))).toBe(
    'assist_not_configured',
  );
  expect(engine.asked).toEqual([]);
}

describe.skipIf(!testServer)('#254 MeetingAssistRun', () => {
  it('a requester without write gets no step', () => withAppDatabase(noWriteNoStep));
  it('CM-15 at 8500 bp the link applies with why and engine, below it waits, below 5000 it drops', () =>
    withAppDatabase(thresholds));
  it('CM-16 action items become suggested tasks with the excerpt copied from the line', () =>
    withAppDatabase(actionsBecomeTasks));
  it('an owner outside the attendees is null', () => withAppDatabase(ownerOutsideAttendees));
  it('no active correlator persona answers assist_not_configured', () =>
    withAppDatabase(noCorrelator));
});
