import { and, eq, ne } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { meetingLinkSuggestions, meetings, pages } from '@uw/db/schema';

const LIMIT = 200;

export type PendingLink = {
  readonly suggestionId: string;
  readonly meetingPageId: string;
  readonly meetingTitle: string;
  readonly meetingArea: string;
  readonly startsAt: Date;
  readonly entityPageId: string;
  readonly entityTitle: string;
  readonly entityType: string;
  readonly confidenceBp: number;
  readonly why: string;
  readonly proposedBy: string;
  readonly engine: string | null;
  readonly model: string | null;
  readonly writer: boolean;
};

const entity = alias(pages, 'entity_page');

async function pendingRows(db: Executor) {
  return db
    .select({
      suggestionId: meetingLinkSuggestions.id,
      meetingPageId: meetingLinkSuggestions.meetingPageId,
      meetingTitle: pages.title,
      meetingArea: pages.jdArea,
      startsAt: meetings.startsAt,
      entityPageId: meetingLinkSuggestions.entityPageId,
      entityTitle: entity.title,
      entityType: entity.type,
      entityArea: entity.jdArea,
      confidenceBp: meetingLinkSuggestions.confidenceBp,
      why: meetingLinkSuggestions.why,
      proposedBy: meetingLinkSuggestions.proposedBy,
      engine: meetingLinkSuggestions.engine,
      model: meetingLinkSuggestions.model,
    })
    .from(meetingLinkSuggestions)
    .innerJoin(pages, eq(pages.id, meetingLinkSuggestions.meetingPageId))
    .innerJoin(meetings, eq(meetings.pageId, meetingLinkSuggestions.meetingPageId))
    .innerJoin(entity, eq(entity.id, meetingLinkSuggestions.entityPageId))
    .where(and(eq(meetingLinkSuggestions.state, 'pending'), ne(pages.status, 'retired')))
    .orderBy(meetings.startsAt)
    .limit(LIMIT);
}

export async function pendingLinks(
  db: Executor,
  actor: Principal,
  at: Date,
): Promise<PendingLink[]> {
  const rows = await pendingRows(db);
  const reads = (area: string) => can(actor, 'read', { kind: 'area', area }, at);
  return rows
    .filter((row) => reads(row.meetingArea) && reads(row.entityArea))
    .map((row) => ({
      suggestionId: row.suggestionId,
      meetingPageId: row.meetingPageId,
      meetingTitle: row.meetingTitle,
      meetingArea: row.meetingArea,
      startsAt: row.startsAt,
      entityPageId: row.entityPageId,
      entityTitle: row.entityTitle,
      entityType: row.entityType,
      confidenceBp: row.confidenceBp,
      why: row.why,
      proposedBy: row.proposedBy,
      engine: row.engine,
      model: row.model,
      writer:
        actor.kind === 'person' && can(actor, 'write', { kind: 'area', area: row.meetingArea }, at),
    }));
}
