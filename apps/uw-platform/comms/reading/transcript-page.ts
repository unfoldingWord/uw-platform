import {
  transcriptFrontmatterSchema,
  type Page,
  type RecordingState,
  type TranscriptFrontmatter,
  type TranscriptLine,
} from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { personNames } from '../../people/directory.ts';
import { readPage } from '../../pages/store.ts';
import { meetingRecord, transcriptLines } from '../meetings/reads.ts';

const ALL_LINES = 100_000;

type PersonChoice = { readonly value: string; readonly label: string };

async function choicesOf(db: Executor, people: readonly string[]): Promise<PersonChoice[]> {
  const names = await personNames(db, people);
  return people.flatMap((id) => {
    const found = names.get(id);
    return found === undefined ? [] : [{ value: id, label: found.displayName }];
  });
}

export type TranscriptReading = {
  readonly frontmatter: TranscriptFrontmatter;
  readonly lines: readonly TranscriptLine[];
  readonly meetingTitle: string | null;
  readonly recording: RecordingState | null;
  readonly people: readonly string[];
  readonly choices: readonly PersonChoice[];
  readonly canWrite: boolean;
};

type MeetingSide = {
  readonly meetingTitle: string | null;
  readonly recording: RecordingState | null;
  readonly people: readonly string[];
};

async function meetingSide(
  db: Executor,
  actor: Principal,
  meetingPageId: string,
  at: Date,
): Promise<MeetingSide> {
  const meetingPage = await readPage(db, actor, meetingPageId, at);
  if (meetingPage === null) return { meetingTitle: null, recording: null, people: [] };
  const record = await meetingRecord(db, actor, meetingPage.id, at);
  const attendees = (record?.attendees ?? []).flatMap((attendee) =>
    'personId' in attendee ? [attendee.personId] : [],
  );
  const organizer = record?.organizerPersonId;
  const people =
    organizer === null || organizer === undefined ? attendees : [organizer, ...attendees];
  return {
    meetingTitle: meetingPage.title,
    recording: record?.recording?.state ?? null,
    people: [...new Set(people)],
  };
}

export async function transcriptReading(
  db: Executor,
  actor: Principal,
  page: Page,
  at: Date,
): Promise<TranscriptReading | null> {
  const frontmatter = transcriptFrontmatterSchema.safeParse(page.frontmatter);
  if (page.type !== 'transcript' || !frontmatter.success) return null;
  const query = { pageId: page.id, fromLine: 0, limit: ALL_LINES };
  const read = await transcriptLines(db, actor, query, at);
  const area = { kind: 'area' as const, area: page.jdArea };
  const side = await meetingSide(db, actor, frontmatter.data.meeting, at);
  return {
    frontmatter: frontmatter.data,
    lines: read?.lines ?? [],
    ...side,
    choices: await choicesOf(db, side.people),
    canWrite: actor.kind === 'person' && can(actor, 'write', area, at),
  };
}
