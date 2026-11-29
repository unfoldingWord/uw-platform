import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Database } from '@uw/db/client';
import { pgConstraint } from '@uw/db/errors';
import { taskOrigins, tasks } from '@uw/db/schema';
import { testServer, withAppDatabase } from '../../testing/postgres.ts';
import { AREA, rigOf } from '../../testing/meetings-rig.ts';
import { seedMeeting } from '../../testing/assist-rig.ts';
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

describe.skipIf(!testServer)('F8 assist task and its origin are one write', () => {
  it('a failed origin write leaves no task and the replay records both', () =>
    withAppDatabase(failedOriginRollsBack));
});
