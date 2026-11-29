import type { AssistLink } from '@uw/contracts';
import type { Principal } from '@uw/core/principal';
import type { Database, Transaction } from '@uw/db/client';
import { lockedTask } from '../../tasks/columns.ts';
import { suggestTask } from '../../tasks/suggest.ts';
import { meetingEntity, writeEntity } from '../meetings/store.ts';
import { proposeLink, recordMeetingOrigin } from './links.ts';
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

async function applyOne(
  tx: Transaction,
  actor: Principal,
  link: AssistLink & { readonly meetingPageId: string; readonly entityNow: string | null },
  write: AssistWrite,
): Promise<'applied' | 'pending' | 'skipped'> {
  if (link.entityNow === link.entityPageId) return 'skipped';
  const fate = linkFate(link.confidenceBp);
  if (fate === 'dropped') return 'skipped';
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
  if (state === 'applied') await writeEntity(tx, meetingPageId, { entityPageId, join: 'assisted' });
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

async function alreadyMade(db: Database, taskId: string): Promise<boolean> {
  return db.transaction(async (tx) => (await lockedTask(tx, taskId)) !== null);
}

export type TaskPlace = {
  readonly meeting: AssistMeeting;
  readonly transcriptPageId: string;
};

export async function applyActions(
  db: Database,
  actor: Principal,
  place: TaskPlace,
  planned: readonly PlannedTask[],
  write: Omit<AssistWrite, 'engine' | 'model' | 'newId'>,
): Promise<number> {
  let made = 0;
  for (const item of planned) {
    if (await alreadyMade(db, item.taskId)) continue;
    const suggested = await suggestTask(
      db,
      actor,
      {
        taskId: item.taskId,
        jdArea: place.meeting.jdArea,
        title: item.title,
        pageId: place.meeting.pageId,
        due: item.due,
        assignees: item.ownerPersonId === null ? [] : [item.ownerPersonId],
        source: 'meeting',
        description: item.excerpt,
      },
      { traceId: write.traceId, at: write.at },
    );
    if (!suggested.ok) continue;
    await recordMeetingOrigin(db, {
      taskId: item.taskId,
      origin: 'meeting',
      meetingPageId: place.meeting.pageId,
      transcriptPageId: place.transcriptPageId,
      lineNo: item.line,
      excerpt: item.excerpt,
      statedDue: item.due,
      recordedBy: actor.identity,
      recordedAt: write.at,
    });
    made += 1;
  }
  return made;
}
