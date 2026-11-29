import { asc, eq, or } from 'drizzle-orm';
import {
  meetingLinkStateSchema,
  taskOriginSchema,
  taskStatusSchema,
  type MeetingLinkState,
  type TaskOrigin,
  type TaskStatus,
} from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { meetingLinkSuggestions, taskOrigins, tasks } from '@uw/db/schema';
import { readPage } from '../../pages/store.ts';
import { meetingView, type MeetingView } from '../meetings/meeting-view.ts';

export type MeetingTaskShown = {
  readonly taskId: string;
  readonly title: string;
  readonly status: TaskStatus;
  readonly assignees: readonly string[];
  readonly due: string | null;
  readonly origin: TaskOrigin | null;
  readonly line: number | null;
  readonly transcriptPageId: string | null;
  readonly mayConfirm: boolean;
};

export type MeetingLinkShown = {
  readonly id: string;
  readonly entityPageId: string;
  readonly entityTitle: string;
  readonly state: MeetingLinkState;
  readonly why: string;
  readonly confidenceBp: number;
  readonly engine: string | null;
};

export type MeetingReading = {
  readonly view: MeetingView;
  readonly tasks: readonly MeetingTaskShown[];
  readonly links: readonly MeetingLinkShown[];
  readonly entityTitle: string | null;
  readonly canWrite: boolean;
};

type Viewer = { readonly actor: Principal; readonly at: Date; readonly organizer: string | null };

function mayConfirm(viewer: Viewer, area: string, assignees: readonly string[]): boolean {
  const { actor } = viewer;
  if (actor.kind !== 'person' || actor.personId === null) return false;
  if (!can(actor, 'write', { kind: 'area', area }, viewer.at)) return false;
  return assignees.includes(actor.personId) || viewer.organizer === actor.personId;
}

async function tasksShown(
  db: Executor,
  pageId: string,
  viewer: Viewer,
): Promise<MeetingTaskShown[]> {
  const rows = await db
    .select({ task: tasks, origin: taskOrigins })
    .from(tasks)
    .leftJoin(taskOrigins, eq(taskOrigins.taskId, tasks.id))
    .where(or(eq(tasks.pageId, pageId), eq(taskOrigins.meetingPageId, pageId)))
    .orderBy(asc(tasks.createdAt), asc(tasks.id));
  return rows
    .filter(({ task }) => can(viewer.actor, 'read', { kind: 'area', area: task.jdArea }, viewer.at))
    .map(({ task, origin }) => ({
      taskId: task.id,
      title: task.title,
      status: taskStatusSchema.parse(task.status),
      assignees: task.assignees,
      due: task.due,
      origin: origin === null ? null : taskOriginSchema.parse(origin.origin),
      line: origin?.lineNo ?? null,
      transcriptPageId: origin?.transcriptPageId ?? null,
      mayConfirm: mayConfirm(viewer, task.jdArea, task.assignees),
    }));
}

async function linksShown(db: Executor, pageId: string, viewer: Viewer) {
  const rows = await db
    .select()
    .from(meetingLinkSuggestions)
    .where(eq(meetingLinkSuggestions.meetingPageId, pageId))
    .orderBy(asc(meetingLinkSuggestions.id));
  const shown: MeetingLinkShown[] = [];
  for (const row of rows) {
    const entity = await readPage(db, viewer.actor, row.entityPageId, viewer.at);
    if (entity === null) continue;
    shown.push({
      id: row.id,
      entityPageId: row.entityPageId,
      entityTitle: entity.title,
      state: meetingLinkStateSchema.parse(row.state),
      why: row.why,
      confidenceBp: row.confidenceBp,
      engine: row.engine,
    });
  }
  return shown;
}

async function titleOf(db: Executor, viewer: Viewer, pageId: string | null) {
  if (pageId === null) return null;
  return (await readPage(db, viewer.actor, pageId, viewer.at))?.title ?? null;
}

export async function meetingReading(
  db: Executor,
  actor: Principal,
  pageId: string,
  at: Date,
): Promise<MeetingReading | null> {
  const view = await meetingView(db, actor, pageId, at);
  if (view === null) return null;
  const viewer = { actor, at, organizer: view.record.organizerPersonId };
  const area = view.record.jdArea;
  return {
    view,
    tasks: await tasksShown(db, pageId, viewer),
    links: await linksShown(db, pageId, viewer),
    entityTitle: await titleOf(db, viewer, view.record.entityPageId),
    canWrite: actor.kind === 'person' && can(actor, 'write', { kind: 'area', area }, at),
  };
}
