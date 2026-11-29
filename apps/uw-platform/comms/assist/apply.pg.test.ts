import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Database } from '@uw/db/client';
import { pgConstraint } from '@uw/db/errors';
import { meetingLinkSuggestions, meetings, taskOrigins, tasks } from '@uw/db/schema';
import { revokeSeededGrant, seedGrant, seedPage } from '@uw/db/test-seed';
import { testServer, withAppDatabase } from '../../testing/postgres.ts';
import { AREA, idOf, rigOf, seedEntity } from '../../testing/meetings-rig.ts';
import { lockWaiters } from '@uw/db/store';
import { lockedMeeting, writeEntity } from '../meetings/store.ts';
import { personWith } from '../../testing/collections.ts';
import { relationTargetsOf } from '../../testing/assist-relations.ts';
import {
  assistDeps,
  recordingStep,
  scriptedEngine,
  seedCorrelator,
  seedMeeting,
} from '../../testing/assist-rig.ts';
import { runMeetingAssist, type AssistStep } from './run.ts';
import { applyActions, type PlannedTask, type TaskPlace } from './apply.ts';

const WRITE = { requestId: randomUUID(), traceId: randomUUID(), at: new Date() };

function plannedAt(taskId: string, line: number): PlannedTask {
  return {
    taskId,
    title: 'Send the Ruth budget',
    ownerPersonId: null,
    line,
    excerpt: 'I will send the Ruth budget by Friday.',
    due: null,
  };
}

async function rowsOf(db: Database, taskId: string) {
  const made = await db.select().from(tasks).where(eq(tasks.id, taskId));
  const origins = await db.select().from(taskOrigins).where(eq(taskOrigins.taskId, taskId));
  return { made, origins };
}

async function failedOriginRollsBack(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const seeded = await seedMeeting(db, rig.ana);
  const meeting = { pageId: seeded.meetingPageId, jdArea: AREA, title: 'Ruth', entityPageId: null };
  const place: TaskPlace = { meeting, transcriptPageId: seeded.transcriptPageId };
  const taskId = randomUUID();
  const refused = await applyActions(db, rig.ana, place, [plannedAt(taskId, 0)], WRITE).then(
    () => null,
    (error: unknown) => pgConstraint(error),
  );
  expect(refused).toBe('task_origins_line_with_transcript');
  const failed = await rowsOf(db, taskId);
  expect(failed.made).toEqual([]);
  expect(failed.origins).toEqual([]);
  expect(await applyActions(db, rig.ana, place, [plannedAt(taskId, 1)], WRITE)).toBe(1);
  const replayed = await rowsOf(db, taskId);
  expect(replayed.made).toHaveLength(1);
  expect(replayed.origins.map((row) => [row.origin, row.meetingPageId, row.lineNo])).toEqual([
    ['meeting', seeded.meetingPageId, 1],
  ]);
  expect(await applyActions(db, rig.ana, place, [plannedAt(taskId, 1)], WRITE)).toBe(0);
  const again = await rowsOf(db, taskId);
  expect([again.made.length, again.origins.length]).toEqual([1, 1]);
}

const ELSEWHERE = '30-39';

async function readerElsewhere(db: Database) {
  const rig = await rigOf(db);
  const eli = await personWith(db, 'eli', [
    { role: 'editor', area: AREA },
    { role: 'viewer', area: '00-09' },
  ]);
  const grantId = randomUUID();
  const at = new Date('2026-01-01T00:00:00.000Z');
  const grant = { id: grantId, personId: idOf(eli), role: 'viewer', scopeKind: 'jd_area' } as const;
  await seedGrant(db, { ...grant, scopeArea: ELSEWHERE, grantedAt: at, expiresAt: null });
  const ruth = randomUUID();
  await seedPage(db, {
    id: ruth,
    type: 'program',
    status: 'active',
    jdArea: ELSEWHERE,
    slug: `program-${ruth.slice(0, 8)}`,
    title: 'Ruth translation',
    bodyMd: '',
  });
  await seedCorrelator(db, rig.ada);
  const { meetingPageId } = await seedMeeting(db, eli);
  return { eli, grantId, ruth, meetingPageId };
}

async function waitingOnALock(db: Database): Promise<void> {
  for (let waited = 0; waited < 3_000; waited += 20) {
    if ((await lockWaiters(db)) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  expect.fail('apply_links never waited on the meeting lock');
}

function personSetsDuring(db: Database, meetingPageId: string, entityPageId: string): AssistStep {
  const record = recordingStep([]);
  return async (name, work) => {
    if (name !== 'apply_links') return record(name, work);
    const held = await db.transaction(async (tx) => {
      await lockedMeeting(tx, meetingPageId);
      await writeEntity(tx, meetingPageId, { entityPageId, join: 'person' });
      const applying = record(name, work);
      await waitingOnALock(db);
      return { applying };
    });
    return held.applying;
  };
}

function revokingBefore(db: Database, grantId: string | null): AssistStep {
  const record = recordingStep([]);
  return async (name, work) => {
    if (name === 'apply_links' && grantId !== null)
      await revokeSeededGrant(db, grantId, new Date());
    return record(name, work);
  };
}

async function linkAfterRun(db: Database, revoke: boolean) {
  const scene = await readerElsewhere(db);
  const why = 'The Ruth program by name.';
  const links = [{ entityPageId: scene.ruth, confidenceBp: 9100, why }];
  const engine = scriptedEngine(['```json\n' + JSON.stringify({ links, actions: [] }) + '\n```']);
  const start = {
    meetingPageId: scene.meetingPageId,
    requesterId: idOf(scene.eli),
    want: 'links' as const,
    requestId: randomUUID(),
  };
  const step = revokingBefore(db, revoke ? scene.grantId : null);
  const ended = await runMeetingAssist(assistDeps(db, engine), start, step);
  const suggestions = await db
    .select({ state: meetingLinkSuggestions.state })
    .from(meetingLinkSuggestions)
    .where(eq(meetingLinkSuggestions.meetingPageId, scene.meetingPageId));
  const targets = await relationTargetsOf(db, scene.meetingPageId);
  const [meeting] = await db
    .select()
    .from(meetings)
    .where(eq(meetings.pageId, scene.meetingPageId));
  return { ended, suggestions, targets, join: meeting?.entityJoin, ruth: scene.ruth };
}

async function readsTheEntityUnderTheLock(db: Database): Promise<void> {
  const scene = await readerElsewhere(db);
  const chosen = await seedEntity(db, 'program', 'Jonah translation');
  const why = 'The Ruth program by name.';
  const links = [{ entityPageId: scene.ruth, confidenceBp: 9100, why }];
  const engine = scriptedEngine(['```json\n' + JSON.stringify({ links, actions: [] }) + '\n```']);
  const start = {
    meetingPageId: scene.meetingPageId,
    requesterId: idOf(scene.eli),
    want: 'links' as const,
    requestId: randomUUID(),
  };
  const step = personSetsDuring(db, scene.meetingPageId, chosen);
  expect(await runMeetingAssist(assistDeps(db, engine), start, step)).toBe('finished');
  const suggestions = await db
    .select({ state: meetingLinkSuggestions.state })
    .from(meetingLinkSuggestions)
    .where(eq(meetingLinkSuggestions.meetingPageId, scene.meetingPageId));
  expect(suggestions).toEqual([{ state: 'pending' }]);
  expect(await relationTargetsOf(db, scene.meetingPageId)).toEqual([chosen]);
  const [meeting] = await db
    .select()
    .from(meetings)
    .where(eq(meetings.pageId, scene.meetingPageId));
  expect(meeting?.entityJoin).toBe('person');
}

async function lostAccessLinksNothing(db: Database): Promise<void> {
  const run = await linkAfterRun(db, true);
  expect(run.ended).toBe('finished');
  expect(run.suggestions).toEqual([]);
  expect(run.targets).toEqual([]);
  expect(run.join).toBe('none');
}

async function keptAccessApplies(db: Database): Promise<void> {
  const run = await linkAfterRun(db, false);
  expect(run.ended).toBe('finished');
  expect(run.suggestions).toEqual([{ state: 'applied' }]);
  expect(run.targets).toEqual([run.ruth]);
  expect(run.join).toBe('assisted');
}

describe.skipIf(!testServer)('F8 assist task and its origin are one write', () => {
  it('a failed origin write leaves no task and the replay records both', () =>
    withAppDatabase(failedOriginRollsBack));
});

describe.skipIf(!testServer)('G8 assist links are re-authorized when they are applied', () => {
  it('an assist link whose target the requester lost access to between finding and applying is neither proposed nor applied', () =>
    withAppDatabase(lostAccessLinksNothing));
  it('the same assist link applies while the requester can still read its target', () =>
    withAppDatabase(keptAccessApplies));
  it('apply_links waits on the meeting lock and reads the entity a person set meanwhile, so the link only waits', () =>
    withAppDatabase(readsTheEntityUnderTheLock));
});
