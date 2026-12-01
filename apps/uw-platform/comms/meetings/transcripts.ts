import type { TranscriptSpeaker } from '@uw/contracts';
import type { Principal } from '@uw/core/principal';
import type { Database } from '@uw/db/client';
import { readPage } from '../../pages/store.ts';
import { createTranscriptPage } from '../../pages/transcript-pages.ts';
import { personNames } from '../../people/directory.ts';
import { nameIndex, resolveTarget, type NamedPerson } from '../../people/name-resolution.ts';
import { attendeesOf } from '../calendar/events.ts';
import type { ZoomRecordings } from '../zoom/client.ts';
import { parseVtt, speakerLabels, transcriptBody } from '../zoom/vtt.ts';
import type { MeetingRow } from './store.ts';

export type TranscriptOutcome =
  | { readonly outcome: 'created' | 'exists'; readonly pageId: string }
  | { readonly outcome: 'no_transcript' | 'unreadable' | 'refused' | 'unreachable' | 'not_found' }
  | { readonly outcome: 'not_permitted' | 'meeting_not_found' };

export type TranscriptDeps = {
  readonly db: Database;
  readonly zoom: ZoomRecordings;
  readonly now: () => Date;
  readonly newId: () => string;
  readonly traceId: string;
};

type Source = { readonly uuid: string; readonly startedAt: Date | null };

const MOST_TITLE = 200;
const SURE: readonly string[] = ['full_name', 'loose_name'];

async function attendeePeople(db: Database, meeting: MeetingRow): Promise<NamedPerson[]> {
  const rows =
    meeting.calendarEventRowId === null ? [] : await attendeesOf(db, [meeting.calendarEventRowId]);
  const ids = rows.flatMap((row) => (row.personId === null ? [] : [row.personId]));
  if (meeting.organizerPersonId !== null) ids.push(meeting.organizerPersonId);
  const names = await personNames(db, ids);
  return [...names.values()]
    .filter((person) => person.status === 'active')
    .map((person) => ({ id: person.personId, name: person.displayName }));
}

function mappedSpeakers(
  labels: readonly string[],
  attendees: readonly NamedPerson[],
): TranscriptSpeaker[] {
  const index = nameIndex(attendees);
  return labels.map((label) => {
    const found = resolveTarget(index, { toPersonId: null, toText: label });
    const sure = found.kind === 'resolved' && SURE.includes(found.by);
    return { label, personId: sure ? found.person.id : null };
  });
}

function titleOf(meetingTitle: string): string {
  return `Transcript of ${meetingTitle}`.slice(0, MOST_TITLE).trim();
}

export async function importTranscript(
  deps: TranscriptDeps,
  actor: Principal,
  meeting: MeetingRow,
  source: Source,
): Promise<TranscriptOutcome> {
  const page = await readPage(deps.db, actor, meeting.pageId, deps.now());
  if (page === null) return { outcome: 'meeting_not_found' };
  const vtt = await deps.zoom.transcriptVtt(source.uuid);
  if (!vtt.ok) return { outcome: vtt.reason };
  if (vtt.value === null) return { outcome: 'no_transcript' };
  const parsed = parseVtt(vtt.value);
  if (parsed === null) return { outcome: 'unreadable' };
  const speakers = mappedSpeakers(
    speakerLabels(parsed.turns),
    await attendeePeople(deps.db, meeting),
  );
  const made = await createTranscriptPage(
    deps.db,
    actor,
    {
      pageId: deps.newId(),
      title: titleOf(page.title),
      bodyMd: transcriptBody(parsed.turns),
      frontmatter: {
        meeting: meeting.pageId,
        source: 'zoom',
        sourceId: source.uuid,
        recordedAt: (source.startedAt ?? meeting.startsAt).toISOString(),
        durationSeconds: parsed.durationSeconds,
        language: null,
        speakers,
      },
    },
    { traceId: deps.traceId, at: deps.now() },
  );
  if (!made.ok)
    return { outcome: made.reason === 'meeting_not_found' ? made.reason : 'not_permitted' };
  return { outcome: made.created ? 'created' : 'exists', pageId: made.pageId };
}
