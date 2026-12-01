import type { AssistLink } from '@uw/contracts';
import type { Principal } from '@uw/core/principal';
import type { Database, Transaction } from '@uw/db/client';
import { pgErrorCode } from '@uw/db/errors';
import { readPage } from '../../pages/store.ts';
import { lockedTask } from '../../tasks/columns.ts';
import { suggestTaskIn, type SuggestedTask } from '../../tasks/suggest.ts';
import { lockedMeeting, meetingEntity, writeEntity } from '../meetings/store.ts';
import { proposeLink, recordMeetingOrigin, type MeetingOrigin } from './links.ts';
import { linkFate, type ActionItem } from './replies.ts';
import type { AssistMeeting } from './sources.ts';

export type AssistWrite = {
  readonly requestId: string;
  readonly traceId: string;
  readonly at: Date;
  readonly engine: string;
  readonly model: string;
  readonly newId: () => string;
};

export type LinksApplied = { readonly applied: number; readonly pending: number };

export type PlannedTask = ActionItem & { readonly taskId: string };

const UNIQUE_VIOLATION = '23505';

async function applyOne(
  tx: Transaction,
  actor: Principal,
  link: AssistLink & { readonly meetingPageId: string; readonly entityNow: string | null },
  write: AssistWrite,
): Promise<'applied' | 'pending' | 'skipped'> {
  if (link.entityNow === link.entityPageId) return 'skipped';
  const fate = linkFate(link.confidenceBp);
  if (fate === 'dropped') return 'skipped';
  if ((await readPage(tx, actor, link.entityPageId, write.at)) === null) return 'skipped';
  const state = fate === 'applied' && link.entityNow === null ? 'applied' : 'pending';
  const { meetingPageId, entityPageId, confidenceBp, why } = link;
  const { requestId, traceId, engine, model } = write;
  const proposal = { meetingPageId, entityPageId, confidenceBp, why, requestId, traceId };
  const made = await proposeLink(tx, {
    ...proposal,
    id: write.newId(),
    proposedBy: actor.identity,
    engine,
    model,
    state,
  });
  if (!made.created) return 'skipped';
  if (state === 'applied') {
    const entity = { entityPageId, join: 'assisted', suggestionId: made.suggestionId } as const;
    await writeEntity(tx, meetingPageId, entity);
  }
  return state;
}

export function applyLinks(
  db: Database,
  actor: Principal,
  meeting: AssistMeeting,
  links: readonly AssistLink[],
  write: AssistWrite,
): Promise<LinksApplied> {
  const ordered = [...links].sort((left, right) => right.confidenceBp - left.confidenceBp);
  return db.transaction(async (tx) => {
    await lockedMeeting(tx, meeting.pageId);
    let entityNow = await meetingEntity(tx, meeting.pageId);
    let applied = 0;
    let pending = 0;
    for (const link of ordered) {
      const done = await applyOne(
        tx,
        actor,
        { ...link, meetingPageId: meeting.pageId, entityNow },
        write,
      );
      if (done === 'applied') {
        entityNow = link.entityPageId;
        applied += 1;
      }
      if (done === 'pending') pending += 1;
    }
    return { applied, pending };
  });
}

export type TaskPlace = {
  readonly meeting: AssistMeeting;
  readonly transcriptPageId: string;
};

type TaskWrite = Omit<AssistWrite, 'engine' | 'model' | 'newId'>;

function suggestionOf(place: TaskPlace, item: PlannedTask): SuggestedTask {
  return {
    taskId: item.taskId,
    jdArea: place.meeting.jdArea,
    title: item.title,
    pageId: place.meeting.pageId,
    due: item.due,
    assignees: item.ownerPersonId === null ? [] : [item.ownerPersonId],
    source: 'meeting',
    description: item.excerpt,
  };
}

function originOf(actor: Principal, place: TaskPlace, item: PlannedTask, at: Date): MeetingOrigin {
  return {
    taskId: item.taskId,
    origin: 'meeting',
    meetingPageId: place.meeting.pageId,
    transcriptPageId: place.transcriptPageId,
    lineNo: item.line,
    excerpt: item.excerpt,
    statedDue: item.due,
    recordedBy: actor.identity,
    recordedAt: at,
  };
}

async function makeOne(
  db: Database,
  actor: Principal,
  place: TaskPlace,
  item: PlannedTask,
  write: TaskWrite,
): Promise<boolean> {
  try {
    return await db.transaction(async (tx) => {
      if ((await lockedTask(tx, item.taskId)) !== null) return false;
      const stamp = { traceId: write.traceId, at: write.at };
      const suggested = await suggestTaskIn(tx, actor, suggestionOf(place, item), stamp);
      if (!suggested.ok) return false;
      await recordMeetingOrigin(tx, originOf(actor, place, item, write.at));
      return true;
    });
  } catch (error) {
    if (pgErrorCode(error) !== UNIQUE_VIOLATION) throw error;
    return false;
  }
}

export async function applyActions(
  db: Database,
  actor: Principal,
  place: TaskPlace,
  planned: readonly PlannedTask[],
  write: TaskWrite,
): Promise<number> {
  let made = 0;
  for (const item of planned) {
    if (await makeOne(db, actor, place, item, write)) made += 1;
  }
  return made;
}
