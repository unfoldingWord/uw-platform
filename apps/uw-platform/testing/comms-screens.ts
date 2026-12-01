import { randomUUID } from 'node:crypto';
import type { Database } from '@uw/db/client';
import { seedPage } from '@uw/db/test-seed';
import type { Clock } from '@uw/harness';
import {
  seedChannelCheck,
  seedLinkSuggestion,
  seedTaskOrigin,
  seedUnmatchedRecording,
} from '../comms/lists/testing/seed.ts';
import { suggestTask } from '../tasks/suggest.ts';
import { seedMeeting } from './assist-rig.ts';
import { AREA, NOW, idOf, rigOf, seedEntity, type Rig } from './meetings-rig.ts';

export const commsClock: Clock = { now: () => NOW };

export const zulipEnv = {
  ZULIP_SITE: 'https://chat.example.org',
  ZULIP_BOT_EMAIL: 'platform-bot@chat.example.org',
  ZULIP_BOT_USER_ID: '7001',
  ZULIP_BOT_API_KEY: 'bot-key',
  ZULIP_CHANNELS: JSON.stringify({ [AREA]: 'tech-slr' }),
};

export type CommsWorld = Rig & {
  readonly meetingPageId: string;
  readonly transcriptPageId: string;
  readonly entityPageId: string;
  readonly suggestionId: string;
  readonly assignedTaskId: string;
  readonly unassignedTaskId: string;
  readonly intakePageId: string;
  readonly recordingId: string;
};

async function seedTask(db: Database, rig: Rig, task: { title: string; assignees: string[] }) {
  const taskId = randomUUID();
  const outcome = await suggestTask(
    db,
    rig.ana,
    {
      taskId,
      jdArea: AREA,
      title: task.title,
      pageId: null,
      due: null,
      assignees: task.assignees,
      source: 'meeting',
      description: '',
    },
    { traceId: randomUUID(), at: NOW },
  );
  if (!outcome.ok) throw new Error(`seeding a task failed: ${outcome.reason}`);
  return taskId;
}

async function seedIntake(db: Database, entityPageId: string): Promise<string> {
  const id = randomUUID();
  await seedPage(db, {
    id,
    type: 'intake',
    status: 'suggested',
    jdArea: AREA,
    slug: `intake-${id.slice(0, 8)}`,
    title: 'Audio versions of the Ruth notes',
    bodyMd: 'Partners asked for audio.',
    frontmatter: { kind: 'idea', filedVia: 'chat', entity: entityPageId, topic: null },
  });
  return id;
}

async function seedTasks(
  db: Database,
  rig: Rig,
  meeting: { meetingPageId: string; transcriptPageId: string },
) {
  const assignedTaskId = await seedTask(db, rig, {
    title: 'Send the Ruth budget',
    assignees: [idOf(rig.ben)],
  });
  await seedTaskOrigin(db, {
    taskId: assignedTaskId,
    origin: 'meeting',
    ...meeting,
    lineNo: 2,
    excerpt: 'I will send the Ruth budget by Friday.',
    recordedBy: rig.ana.identity,
    at: NOW,
  });
  const unassignedTaskId = await seedTask(db, rig, {
    title: 'Share the style guide',
    assignees: [],
  });
  await seedTaskOrigin(db, {
    taskId: unassignedTaskId,
    origin: 'chat',
    meetingPageId: null,
    transcriptPageId: null,
    lineNo: null,
    excerpt: 'Share the style guide',
    recordedBy: rig.ana.identity,
    at: NOW,
  });
  return { assignedTaskId, unassignedTaskId };
}

export async function commsWorld(db: Database): Promise<CommsWorld> {
  const rig = await rigOf(db);
  const meeting = await seedMeeting(db, rig.ana, [rig.ben]);
  const entityPageId = await seedEntity(db, 'program', 'Key terms');
  const suggestionId = await seedLinkSuggestion(db, {
    meetingPageId: meeting.meetingPageId,
    entityPageId,
    confidenceBp: 7200,
    why: 'The meeting spends lines 2 to 3 on Ruth checks, which Key terms tracks.',
    proposedBy: rig.ana.identity,
  });
  const tasks = await seedTasks(db, rig, meeting);
  await seedChannelCheck(db, {
    jdArea: AREA,
    channel: 'tech-slr',
    outcome: 'drift',
    readersMissing: [idOf(rig.vic)],
    membersWithoutRead: ['former.volunteer@example.org'],
    checkedAt: NOW,
  });
  return {
    ...rig,
    ...meeting,
    ...tasks,
    entityPageId,
    suggestionId,
    intakePageId: await seedIntake(db, entityPageId),
    recordingId: await seedUnmatchedRecording(db, NOW),
  };
}
