import {
  ORIGIN_EXCERPT_LIMIT,
  transcriptFrontmatterSchema,
  type CommsCommandOf,
  type ErrorReason,
  type TranscriptLine,
} from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Database } from '@uw/db/client';
import { readPage } from '../pages/store.ts';
import { suggestTask } from '../tasks/suggest.ts';
import { recordMeetingOrigin } from './assist/links.ts';
import { captureLine } from './chat/captures.ts';
import { transcriptLines } from './meetings/reads.ts';
import { meetingByPage } from './meetings/store.ts';

export type LineWrite = {
  readonly traceId: string;
  readonly at: Date;
  readonly newId: () => string;
};

export type LineResult =
  | { readonly ok: true; readonly id: string; readonly detail: string | null }
  | { readonly ok: false; readonly reason: ErrorReason };

type Anchored = {
  readonly transcriptPageId: string;
  readonly meetingPageId: string;
  readonly jdArea: string;
  readonly line: TranscriptLine;
};

type Refused = { readonly ok: false; readonly reason: ErrorReason };

async function writableMeetingOf(
  db: Database,
  actor: Principal,
  transcriptPageId: string,
  at: Date,
): Promise<
  { readonly pageId: string; readonly meetingPageId: string; readonly jdArea: string } | Refused
> {
  const page = await readPage(db, actor, transcriptPageId, at);
  const frontmatter = transcriptFrontmatterSchema.safeParse(page?.frontmatter);
  if (page?.type !== 'transcript' || !frontmatter.success) {
    return { ok: false, reason: 'page_not_found' };
  }
  const meeting = await meetingByPage(db, frontmatter.data.meeting);
  if (meeting === null) return { ok: false, reason: 'meeting_not_found' };
  const area = { kind: 'area' as const, area: meeting.jdArea };
  if (actor.kind !== 'person' || !can(actor, 'write', area, at)) {
    return { ok: false, reason: 'not_permitted' };
  }
  return { pageId: page.id, meetingPageId: meeting.pageId, jdArea: meeting.jdArea };
}

async function anchoredLine(
  db: Database,
  actor: Principal,
  place: { readonly transcriptPageId: string; readonly line: number },
  at: Date,
): Promise<Anchored | Refused> {
  const meeting = await writableMeetingOf(db, actor, place.transcriptPageId, at);
  if ('ok' in meeting) return meeting;
  const query = { pageId: meeting.pageId, fromLine: place.line - 1, limit: 1 };
  const line = (await transcriptLines(db, actor, query, at))?.lines[0];
  if (line?.n !== place.line) return { ok: false, reason: 'invalid_value' };
  return {
    transcriptPageId: meeting.pageId,
    meetingPageId: meeting.meetingPageId,
    jdArea: meeting.jdArea,
    line,
  };
}

function lineExcerpt(line: TranscriptLine): string {
  return `${line.speaker}: ${line.text}`.slice(0, ORIGIN_EXCERPT_LIMIT);
}

export async function suggestTaskFromLine(
  db: Database,
  actor: Principal,
  command: CommsCommandOf<'suggest_task_from_line'>,
  write: LineWrite,
): Promise<LineResult> {
  const anchored = await anchoredLine(db, actor, command, write.at);
  if ('ok' in anchored) return anchored;
  const taskId = write.newId();
  const excerpt = lineExcerpt(anchored.line);
  const suggested = await suggestTask(
    db,
    actor,
    {
      taskId,
      jdArea: anchored.jdArea,
      title: command.title.trim(),
      pageId: anchored.meetingPageId,
      due: command.due,
      assignees: command.ownerPersonId === null ? [] : [command.ownerPersonId],
      source: 'transcript',
      description: excerpt,
    },
    write,
  );
  if (!suggested.ok) return suggested;
  await recordMeetingOrigin(db, {
    taskId,
    origin: 'meeting',
    meetingPageId: anchored.meetingPageId,
    transcriptPageId: anchored.transcriptPageId,
    lineNo: anchored.line.n,
    excerpt,
    statedDue: command.due,
    recordedBy: actor.identity,
    recordedAt: write.at,
  });
  return { ok: true, id: taskId, detail: null };
}

export async function captureLineAsDecision(
  db: Database,
  actor: Principal,
  command: CommsCommandOf<'capture_line_as_decision'>,
  write: LineWrite,
): Promise<LineResult> {
  const anchored = await anchoredLine(db, actor, command, write.at);
  if ('ok' in anchored) return anchored;
  const captured = await captureLine(
    db,
    actor,
    {
      pageId: anchored.meetingPageId,
      heading: 'Decisions',
      line: `${lineExcerpt(anchored.line)} (line ${String(anchored.line.n)})`,
      requestId: command.requestId,
    },
    write,
  );
  if (!captured.ok) return captured;
  return { ok: true, id: anchored.meetingPageId, detail: captured.outcome };
}
