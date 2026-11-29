import { randomUUID } from 'node:crypto';
import type { Executor } from '@uw/db/client';
import {
  channelChecks,
  meetingLinkSuggestions,
  meetingRecordings,
  taskOrigins,
} from '@uw/db/schema';

export type SeedLink = {
  readonly meetingPageId: string;
  readonly entityPageId: string;
  readonly confidenceBp: number;
  readonly why: string;
  readonly proposedBy: string;
};

export async function seedLinkSuggestion(db: Executor, link: SeedLink): Promise<string> {
  const id = randomUUID();
  await db.insert(meetingLinkSuggestions).values({
    id,
    ...link,
    engine: link.proposedBy.startsWith('agent:') ? null : 'claude-messages',
    model: link.proposedBy.startsWith('agent:') ? null : 'claude-sonnet-5',
    state: 'pending',
    requestId: randomUUID(),
    traceId: randomUUID(),
  });
  return id;
}

export type SeedCheck = {
  readonly jdArea: string;
  readonly channel: string | null;
  readonly outcome: string;
  readonly readersMissing: readonly string[];
  readonly membersWithoutRead: readonly string[];
  readonly checkedAt: Date;
};

export async function seedChannelCheck(db: Executor, check: SeedCheck): Promise<void> {
  await db.insert(channelChecks).values({
    id: randomUUID(),
    ...check,
    readersMissing: [...check.readersMissing],
    membersWithoutRead: [...check.membersWithoutRead],
    membersWithoutReadCount: check.membersWithoutRead.length,
  });
}

export type SeedOrigin = {
  readonly taskId: string;
  readonly origin: 'chat' | 'meeting' | 'agent';
  readonly meetingPageId: string | null;
  readonly transcriptPageId: string | null;
  readonly lineNo: number | null;
  readonly excerpt: string | null;
  readonly recordedBy: string;
  readonly at: Date;
};

export async function seedTaskOrigin(db: Executor, origin: SeedOrigin): Promise<void> {
  const { at, ...rest } = origin;
  await db.insert(taskOrigins).values({ ...rest, recordedAt: at });
}

export async function seedUnmatchedRecording(
  db: Executor,
  at: Date,
  hostEmail = 'host@example.org',
): Promise<string> {
  const id = randomUUID();
  await db.insert(meetingRecordings).values({
    id,
    meetingPageId: null,
    zoomMeetingUuid: `uuid-${id.slice(0, 8)}`,
    zoomFileId: `file-${id.slice(0, 8)}`,
    fileKind: 'video',
    contentType: 'video/mp4',
    bytes: 1024,
    state: 'pending',
    hostEmail,
    recordedFrom: at,
    recordedTo: new Date(at.getTime() + 2_640_000),
  });
  return id;
}
