import { and, eq } from 'drizzle-orm';
import { ORIGIN_EXCERPT_LIMIT, type MeetingLinkState, type TaskOrigin } from '@uw/contracts';
import type { Executor } from '@uw/db/client';
import { meetingLinkSuggestions, taskOrigins } from '@uw/db/schema';

export type SuggestionRow = typeof meetingLinkSuggestions.$inferSelect;

export type LinkProposal = {
  readonly id: string;
  readonly meetingPageId: string;
  readonly entityPageId: string;
  readonly confidenceBp: number;
  readonly why: string;
  readonly proposedBy: string;
  readonly engine: string | null;
  readonly model: string | null;
  readonly state: 'pending' | 'applied';
  readonly requestId: string;
  readonly traceId: string;
};

export type Proposed = { readonly suggestionId: string; readonly created: boolean };

async function pendingId(db: Executor, proposal: LinkProposal): Promise<string | null> {
  const [row] = await db
    .select({ id: meetingLinkSuggestions.id })
    .from(meetingLinkSuggestions)
    .where(
      and(
        eq(meetingLinkSuggestions.meetingPageId, proposal.meetingPageId),
        eq(meetingLinkSuggestions.entityPageId, proposal.entityPageId),
        eq(meetingLinkSuggestions.state, 'pending'),
      ),
    );
  return row?.id ?? null;
}

export async function proposeLink(db: Executor, proposal: LinkProposal): Promise<Proposed> {
  const [row] = await db
    .insert(meetingLinkSuggestions)
    .values({ ...proposal, decidedBy: null, decidedAt: null })
    .onConflictDoNothing()
    .returning({ id: meetingLinkSuggestions.id });
  if (row !== undefined) return { suggestionId: row.id, created: true };
  return { suggestionId: (await pendingId(db, proposal)) ?? proposal.id, created: false };
}

export async function lockedSuggestion(db: Executor, id: string): Promise<SuggestionRow | null> {
  const [row] = await db
    .select()
    .from(meetingLinkSuggestions)
    .where(eq(meetingLinkSuggestions.id, id))
    .for('update');
  return row ?? null;
}

export type Settling = {
  readonly state: Exclude<MeetingLinkState, 'pending' | 'applied'>;
  readonly decidedBy: string;
  readonly decidedAt: Date;
};

export async function settleSuggestion(db: Executor, id: string, settling: Settling) {
  await db.update(meetingLinkSuggestions).set(settling).where(eq(meetingLinkSuggestions.id, id));
}

export type MeetingOrigin = {
  readonly taskId: string;
  readonly origin: Extract<TaskOrigin, 'meeting' | 'agent'>;
  readonly meetingPageId: string;
  readonly transcriptPageId: string | null;
  readonly lineNo: number | null;
  readonly excerpt: string | null;
  readonly statedDue: string | null;
  readonly recordedBy: string;
  readonly recordedAt: Date;
};

export async function recordMeetingOrigin(db: Executor, origin: MeetingOrigin): Promise<void> {
  await db
    .insert(taskOrigins)
    .values({ ...origin, excerpt: origin.excerpt?.slice(0, ORIGIN_EXCERPT_LIMIT) ?? null })
    .onConflictDoNothing();
}
