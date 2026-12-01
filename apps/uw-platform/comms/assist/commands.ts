import { type CommsCommandOf, type ErrorReason } from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Database, Transaction } from '@uw/db/client';
import { readPage } from '../../pages/store.ts';
import { lockedMeeting, meetingByPage, meetingEntity, writeEntity } from '../meetings/store.ts';
import { lockedSuggestion, settleSuggestion, type SuggestionRow } from './links.ts';
import { activeCorrelator } from './persona.ts';

type AssistStarter = {
  create(options: {
    readonly id: string;
    readonly params: {
      readonly meetingPageId: string;
      readonly requesterId: string;
      readonly want: 'links' | 'tasks' | 'both';
      readonly requestId: string;
      readonly traceId: string;
    };
  }): Promise<unknown>;
};

export type AssistCommandDeps = {
  readonly db: Database;
  readonly now: () => Date;
  readonly traceId: string;
  readonly assist: AssistStarter | null;
};

export type AssistCommandResult =
  | { readonly ok: true; readonly id: string; readonly detail: string | null }
  | { readonly ok: false; readonly reason: ErrorReason };

type Refused = { readonly ok: false; readonly reason: ErrorReason };

function writesIn(actor: Principal, area: string, at: Date): boolean {
  return actor.kind === 'person' && can(actor, 'write', { kind: 'area', area }, at);
}

async function writableMeeting(
  db: Database | Transaction,
  actor: Principal,
  pageId: string,
  at: Date,
): Promise<{ readonly jdArea: string } | Refused> {
  const page = await readPage(db, actor, pageId, at);
  const meeting = page === null ? null : await meetingByPage(db, pageId);
  if (meeting === null) return { ok: false, reason: 'meeting_not_found' };
  if (!writesIn(actor, meeting.jdArea, at)) return { ok: false, reason: 'not_permitted' };
  return { jdArea: meeting.jdArea };
}

export async function requestMeetingAssist(
  deps: AssistCommandDeps,
  actor: Principal,
  command: CommsCommandOf<'request_meeting_assist'>,
): Promise<AssistCommandResult> {
  const at = deps.now();
  const meeting = await writableMeeting(deps.db, actor, command.meetingPageId, at);
  if ('ok' in meeting) return meeting;
  if (deps.assist === null || actor.personId === null) return { ok: false, reason: 'not_wired' };
  if ((await activeCorrelator(deps.db)) === null) {
    return { ok: false, reason: 'assist_not_configured' };
  }
  const params = {
    meetingPageId: command.meetingPageId,
    requesterId: actor.personId,
    want: command.want,
    requestId: command.requestId,
    traceId: deps.traceId,
  };
  await deps.assist.create({ id: command.requestId, params });
  return { ok: true, id: command.requestId, detail: command.want };
}

async function decidable(
  tx: Transaction,
  actor: Principal,
  suggestionId: string,
  at: Date,
): Promise<SuggestionRow | Refused> {
  const row = await lockedSuggestion(tx, suggestionId);
  if (row === null) return { ok: false, reason: 'link_suggestion_not_found' };
  const meeting = await writableMeeting(tx, actor, row.meetingPageId, at);
  if ('ok' in meeting) {
    const hidden = meeting.reason === 'meeting_not_found';
    return hidden ? { ok: false, reason: 'link_suggestion_not_found' } : meeting;
  }
  if ((await readPage(tx, actor, row.entityPageId, at)) === null) {
    return { ok: false, reason: 'page_not_found' };
  }
  return row;
}

async function decideWithin(
  tx: Transaction,
  actor: Principal,
  command: CommsCommandOf<'decide_link_suggestion'>,
  at: Date,
): Promise<AssistCommandResult> {
  const row = await decidable(tx, actor, command.suggestionId, at);
  if ('ok' in row) return row;
  if (row.state !== 'pending') return { ok: false, reason: 'link_suggestion_settled' };
  const state = command.decision === 'accept' ? 'accepted' : 'rejected';
  await settleSuggestion(tx, row.id, { state, decidedBy: actor.identity, decidedAt: at });
  if (state === 'accepted') {
    const entity = {
      entityPageId: row.entityPageId,
      join: 'assisted',
      suggestionId: row.id,
    } as const;
    await writeEntity(tx, row.meetingPageId, entity);
  }
  return { ok: true, id: row.id, detail: state };
}

export function decideLinkSuggestion(
  deps: AssistCommandDeps,
  actor: Principal,
  command: CommsCommandOf<'decide_link_suggestion'>,
): Promise<AssistCommandResult> {
  const at = deps.now();
  return deps.db.transaction((tx) => decideWithin(tx, actor, command, at));
}

async function undoWithin(
  tx: Transaction,
  actor: Principal,
  command: CommsCommandOf<'undo_meeting_link'>,
  at: Date,
): Promise<AssistCommandResult> {
  const row = await decidable(tx, actor, command.suggestionId, at);
  if ('ok' in row) return row;
  if (row.state !== 'applied') return { ok: false, reason: 'link_suggestion_settled' };
  const meeting = await lockedMeeting(tx, row.meetingPageId);
  const current =
    meeting?.entitySuggestionId === row.id &&
    (await meetingEntity(tx, row.meetingPageId)) === row.entityPageId;
  if (!current) return { ok: false, reason: 'link_suggestion_settled' };
  await settleSuggestion(tx, row.id, { state: 'undone', decidedBy: actor.identity, decidedAt: at });
  await writeEntity(tx, row.meetingPageId, { entityPageId: null, join: 'none' });
  return { ok: true, id: row.id, detail: 'undone' };
}

export function undoMeetingLink(
  deps: AssistCommandDeps,
  actor: Principal,
  command: CommsCommandOf<'undo_meeting_link'>,
): Promise<AssistCommandResult> {
  const at = deps.now();
  return deps.db.transaction((tx) => undoWithin(tx, actor, command, at));
}
