import { and, eq, inArray, sql } from 'drizzle-orm';
import { taskOriginSchema, type TaskOrigin } from '@uw/contracts';
import { can, grantedAreas } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { meetings, pages, taskOrigins, tasks } from '@uw/db/schema';

const LIMIT = 200;

export type SuggestedLine = {
  readonly taskId: string;
  readonly title: string;
  readonly jdArea: string;
  readonly due: string | null;
  readonly assignees: readonly string[];
  readonly createdBy: string;
  readonly origin: TaskOrigin | null;
  readonly meetingPageId: string | null;
  readonly meetingTitle: string | null;
  readonly transcriptPageId: string | null;
  readonly line: number | null;
  readonly excerpt: string | null;
  readonly organizer: boolean;
};

export type SuggestedTasks = {
  readonly mine: readonly SuggestedLine[];
  readonly unassigned: readonly SuggestedLine[];
};

type Row = {
  readonly taskId: string;
  readonly title: string;
  readonly jdArea: string;
  readonly due: string | null;
  readonly assignees: string[];
  readonly createdBy: string;
  readonly origin: string | null;
  readonly meetingPageId: string | null;
  readonly meetingTitle: string | null;
  readonly transcriptPageId: string | null;
  readonly line: number | null;
  readonly excerpt: string | null;
  readonly organizerPersonId: string | null;
};

function areaClause(actor: Principal, at: Date) {
  const granted = grantedAreas(actor, at);
  if (granted.kind === 'all') return undefined;
  return granted.areas.length === 0 ? sql`false` : inArray(tasks.jdArea, [...granted.areas]);
}

async function suggestedRows(db: Executor, actor: Principal, at: Date): Promise<Row[]> {
  return db
    .select({
      taskId: tasks.id,
      title: tasks.title,
      jdArea: tasks.jdArea,
      due: tasks.due,
      assignees: tasks.assignees,
      createdBy: tasks.createdBy,
      origin: taskOrigins.origin,
      meetingPageId: taskOrigins.meetingPageId,
      meetingTitle: pages.title,
      transcriptPageId: taskOrigins.transcriptPageId,
      line: taskOrigins.lineNo,
      excerpt: taskOrigins.excerpt,
      organizerPersonId: meetings.organizerPersonId,
    })
    .from(tasks)
    .leftJoin(taskOrigins, eq(taskOrigins.taskId, tasks.id))
    .leftJoin(meetings, eq(meetings.pageId, taskOrigins.meetingPageId))
    .leftJoin(pages, eq(pages.id, taskOrigins.meetingPageId))
    .where(and(eq(tasks.status, 'suggested'), areaClause(actor, at)))
    .orderBy(tasks.createdAt)
    .limit(LIMIT);
}

function lineOf(row: Row, personId: string | null): SuggestedLine {
  const parsed = taskOriginSchema.safeParse(row.origin);
  return {
    taskId: row.taskId,
    title: row.title,
    jdArea: row.jdArea,
    due: row.due,
    assignees: row.assignees,
    createdBy: row.createdBy,
    origin: parsed.success ? parsed.data : null,
    meetingPageId: row.meetingPageId,
    meetingTitle: row.meetingTitle,
    transcriptPageId: row.transcriptPageId,
    line: row.line,
    excerpt: row.excerpt,
    organizer: personId !== null && row.organizerPersonId === personId,
  };
}

function confirmable(line: SuggestedLine, personId: string | null): boolean {
  return personId !== null && (line.assignees.includes(personId) || line.organizer);
}

export async function suggestedTasksFor(
  db: Executor,
  actor: Principal,
  at: Date,
): Promise<SuggestedTasks> {
  const personId = actor.kind === 'person' ? actor.personId : null;
  if (personId === null) return { mine: [], unassigned: [] };
  const rows = await suggestedRows(db, actor, at);
  const lines = rows
    .filter((row) => can(actor, 'write', { kind: 'area', area: row.jdArea }, at))
    .map((row) => lineOf(row, personId));
  return {
    mine: lines.filter((line) => confirmable(line, personId)),
    unassigned: lines.filter((line) => line.assignees.length === 0 && !line.organizer),
  };
}

export async function suggestedTaskCount(
  db: Executor,
  actor: Principal,
  at: Date,
): Promise<number> {
  const { mine } = await suggestedTasksFor(db, actor, at);
  return mine.length;
}
