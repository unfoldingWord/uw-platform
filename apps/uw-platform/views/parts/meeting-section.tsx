import type { Child } from 'hono/jsx';
import type { RecordingState } from '@uw/contracts';
import { formatInstant } from '@uw/core/dates';
import type { Executor } from '@uw/db/client';
import { Badge } from '@uw/ui/components/badge.tsx';
import { Button } from '@uw/ui/components/button.tsx';
import { PlatformCommandForm } from '@uw/ui/components/command-form.tsx';
import { HumanWaitChip } from '@uw/ui/components/human-action.tsx';
import { Section } from '@uw/ui/components/section.tsx';
import {
  meetingReading,
  type MeetingLinkShown,
  type MeetingReading,
} from '../../comms/reading/meeting-page.ts';
import { meetingRecordingPath, transcriptLinePath } from './comms-paths.ts';
import type { ScreenKernel } from './frame.tsx';
import { Properties, type Fact } from './page-read.tsx';
import { pageLink } from './page-shown.ts';
import { commsCommandsPath, meetingLinksPath, pagePath } from './paths.ts';
import { namesOf } from './person.tsx';
import { ConfirmedTasks, PersonOf, plural, SuggestedTasks, type Shown } from './meeting-tasks.tsx';

type Page = { readonly id: string; readonly type: string };

export type MeetingParts = {
  readonly sections: Child;
  readonly rail: Child;
  readonly band: Child;
};

const LINE_MARK = /^(.*) \(line (\d+)\)$/;
const PERCENT = 100;
const BASIS_POINTS = 10_000;

const recordingWords: Readonly<Record<RecordingState, string>> = {
  pending: 'Waiting to copy from Zoom',
  copying: 'Copying from Zoom',
  stored: 'Stored',
  too_large: 'Too large to store; open it in Zoom',
  failed: 'Copy failed',
  not_wired: 'Zoom is not set up',
};

function CommandButton(props: {
  readonly command: string;
  readonly scope: string;
  readonly label: string;
  readonly done: string;
  readonly fields: Readonly<Record<string, string>>;
}) {
  return (
    <PlatformCommandForm
      endpoint={commsCommandsPath()}
      command={props.command}
      scope={props.scope}
      done={props.done}
      inline
    >
      {Object.entries(props.fields).map(([name, value]) => (
        <input type="hidden" name={name} value={value} />
      ))}
      <Button type="submit" size="sm" name="command" value={props.command}>
        {props.label}
      </Button>
    </PlatformCommandForm>
  );
}

function Attendees(props: { readonly shown: Shown }) {
  const { record, guestEmails } = props.shown.reading.view;
  const people = record.attendees.flatMap((attendee) =>
    'personId' in attendee ? [attendee.personId] : [],
  );
  const organizer = record.organizerPersonId;
  const listed = [...new Set([...(organizer === null ? [] : [organizer]), ...people])];
  return (
    <Section title="Attendees" tight attrs={{ 'data-meeting-section': 'attendees' }}>
      <p class="m-0 flex flex-wrap items-center gap-3 text-sm">
        {listed.map((personId) => (
          <span class="inline-flex items-center gap-1">
            <PersonOf shown={props.shown} personId={personId} />
            {personId === organizer ? <span class="text-text-3">organizer</span> : null}
          </span>
        ))}
        {guestEmails.length === 0 ? null : (
          <span class="text-text-3">
            {`${plural(guestEmails.length, 'guest', 'guests')} outside the directory`}
          </span>
        )}
        {listed.length === 0 && guestEmails.length === 0 ? (
          <span class="text-text-3">No attendees are known yet.</span>
        ) : null}
      </p>
    </Section>
  );
}

type RecordingRow = MeetingReading['view']['recordings'][number];

function RecordingLine(props: { readonly shown: Shown; readonly recording: RecordingRow }) {
  const { recording } = props;
  const meetingId = props.shown.reading.view.record.pageId;
  const kind = recording.kind === 'video' ? 'Video' : 'Audio';
  if (recording.state === 'stored') {
    return (
      <li class="flex flex-wrap items-center gap-2">
        <a href={meetingRecordingPath(meetingId, recording.id)} class={pageLink}>
          {`Play the ${kind.toLowerCase()} recording`}
        </a>
        <span class="text-text-3">{`${kind} · stored`}</span>
      </li>
    );
  }
  const failure = recording.state === 'failed' && recording.failureReason !== null;
  const retry = recording.state === 'failed' || recording.state === 'not_wired';
  return (
    <li class="flex flex-wrap items-center gap-2">
      <span>{`${kind}: ${recordingWords[recording.state]}${failure ? `, ${recording.failureReason ?? ''}` : ''}`}</span>
      {retry && props.shown.reading.canWrite ? (
        <CommandButton
          command="retry_recording_copy"
          scope={recording.id}
          label="Retry"
          done="Copy started. Reload to see it."
          fields={{ recordingId: recording.id }}
        />
      ) : null}
    </li>
  );
}

function Recording(props: { readonly shown: Shown }) {
  const { recordings, record } = props.shown.reading.view;
  return (
    <Section title="Recording and transcript" tight attrs={{ 'data-meeting-section': 'recording' }}>
      <ul class="m-0 flex list-none flex-col gap-2 p-0 text-sm">
        {recordings.length === 0 ? <li class="text-text-3">No recording yet.</li> : null}
        {recordings.map((recording) => (
          <RecordingLine shown={props.shown} recording={recording} />
        ))}
        <li>
          {record.transcriptPageId === null ? (
            <span class="text-text-3">No transcript yet.</span>
          ) : (
            <a href={pagePath(record.transcriptPageId)} class={pageLink}>
              Read the transcript
            </a>
          )}
        </li>
      </ul>
    </Section>
  );
}

function Decision(props: { readonly text: string; readonly transcriptPageId: string | null }) {
  const marked = LINE_MARK.exec(props.text);
  if (marked === null || props.transcriptPageId === null) return <li>{props.text}</li>;
  const line = Number(marked[2]);
  return (
    <li>
      {`${marked[1] ?? ''} `}
      <a href={transcriptLinePath(props.transcriptPageId, line)} class={pageLink}>
        {`line ${String(line)}`}
      </a>
    </li>
  );
}

function Decisions(props: { readonly shown: Shown }) {
  const { record } = props.shown.reading.view;
  return (
    <Section title="Decisions" tight attrs={{ 'data-meeting-section': 'decisions' }}>
      {record.decisions.length === 0 ? (
        <p class="m-0 text-sm text-text-3">No decisions captured yet.</p>
      ) : (
        <ul class="m-0 flex flex-col gap-2 pl-5 text-sm">
          {record.decisions.map((text) => (
            <Decision text={text} transcriptPageId={record.transcriptPageId} />
          ))}
        </ul>
      )}
    </Section>
  );
}

function AppliedLink(props: { readonly shown: Shown; readonly link: MeetingLinkShown }) {
  const { link } = props;
  const percent = Math.round((link.confidenceBp / BASIS_POINTS) * PERCENT);
  const by = link.engine === null ? 'Applied by a person' : 'Applied automatically by a model run';
  return (
    <li class="flex flex-col gap-1">
      <span class="flex flex-wrap items-center gap-2">
        <a href={pagePath(link.entityPageId)} class={pageLink}>
          {link.entityTitle}
        </a>
        <Badge tone="info">{`applied ${String(percent)}%`}</Badge>
        {props.shown.reading.canWrite ? (
          <CommandButton
            command="undo_meeting_link"
            scope={link.id}
            label="Undo"
            done="Undone. Reload to see the links."
            fields={{ suggestionId: link.id }}
          />
        ) : null}
      </span>
      <span class="text-xs text-text-3">{`${by}: ${link.why}`}</span>
    </li>
  );
}

function Links(props: { readonly shown: Shown }) {
  const { links } = props.shown.reading;
  const applied = links.filter((link) => link.state === 'applied');
  const pending = links.filter((link) => link.state === 'pending').length;
  if (applied.length === 0 && pending === 0) return null;
  return (
    <Section title="Links" tight attrs={{ 'data-meeting-section': 'links' }}>
      <ul class="m-0 flex list-none flex-col gap-3 p-0 text-sm">
        {applied.map((link) => (
          <AppliedLink shown={props.shown} link={link} />
        ))}
      </ul>
      {pending === 0 ? null : (
        <a href={meetingLinksPath()} class={`${pageLink} text-sm`}>
          {`Review ${plural(pending, 'proposed link', 'proposed links')}`}
        </a>
      )}
    </Section>
  );
}

function waitingCount(reading: MeetingReading): number {
  return reading.tasks.filter((task) => task.status === 'suggested' && task.mayConfirm).length;
}

function Band(props: { readonly count: number }) {
  if (props.count === 0) return null;
  const waits = props.count === 1 ? 'waits' : 'wait';
  return (
    <p data-meeting-band="" class="m-0 flex flex-wrap items-center gap-3 text-sm">
      <HumanWaitChip
        text={`${plural(props.count, 'suggested task', 'suggested tasks')} ${waits} for you`}
      />
      <a href="#tasks" class={pageLink}>
        Review them
      </a>
    </p>
  );
}

function whenOf(record: MeetingReading['view']['record']): string {
  const starts = formatInstant(new Date(record.startsAt));
  const ends = formatInstant(new Date(record.endsAt));
  const zone = record.timeZone === null ? '' : ` (${record.timeZone})`;
  return `${starts} to ${ends.slice(starts.indexOf(' ') + 1)}${zone}`;
}

function calendarFacts(shown: Shown): Fact[] {
  const { calendar } = shown.reading.view;
  if (calendar === null) return [];
  const outcome =
    calendar.lastSyncOutcome === 'ok'
      ? ''
      : `, last sync ${calendar.lastSyncOutcome.replace('_', ' ')}`;
  const paused = calendar.pausedReason === null ? '' : ', watching paused';
  return [
    {
      label: 'Calendar',
      value: `${calendar.sourceLabel}, synced ${formatInstant(new Date(calendar.syncedAt))}${outcome}${paused}`,
    },
  ];
}

function meetingFacts(shown: Shown): Fact[] {
  const { view, entityTitle } = shown.reading;
  const provenance =
    view.calendar === null ? 'Set on the platform' : 'From Google Calendar · the calendar wins';
  const facts: Fact[] = [
    {
      label: 'When',
      value: (
        <span class="flex flex-col gap-1">
          <span>{whenOf(view.record)}</span>
          <span class="text-xs text-text-3">{provenance}</span>
        </span>
      ),
    },
  ];
  if (view.record.organizerPersonId !== null) {
    facts.push({
      label: 'Organizer',
      value: <PersonOf shown={shown} personId={view.record.organizerPersonId} />,
    });
  }
  if (view.record.entityPageId !== null && entityTitle !== null) {
    facts.push({
      label: 'Belongs to',
      value: (
        <a href={pagePath(view.record.entityPageId)} class={pageLink}>
          {entityTitle}
        </a>
      ),
    });
  }
  facts.push(...calendarFacts(shown));
  if (view.zoomMeetingId !== null) facts.push({ label: 'Zoom', value: view.zoomMeetingId });
  return facts;
}

function MeetingActions(props: { readonly shown: Shown }) {
  const { reading } = props.shown;
  if (!reading.canWrite) return null;
  const meetingPageId = reading.view.record.pageId;
  const retry =
    reading.view.calendarCreate === 'failed' || reading.view.calendarCreate === 'not_wired';
  return (
    <div data-meeting-actions="" class="flex flex-col gap-2">
      <CommandButton
        command="request_meeting_assist"
        scope={meetingPageId}
        label="Suggest links and action items"
        done="Started. Reload in a minute to see what it found."
        fields={{ meetingPageId, want: 'both' }}
      />
      <p class="m-0 text-xs text-text-3">
        Runs a model over the transcript. Sure links apply with their reason; the rest wait for
        review.
      </p>
      {retry ? (
        <CommandButton
          command="retry_calendar_event"
          scope={meetingPageId}
          label="Retry calendar event"
          done="Tried again. Reload to see the outcome."
          fields={{ meetingPageId }}
        />
      ) : null}
    </div>
  );
}

function peopleOf(reading: MeetingReading): string[] {
  const { record } = reading.view;
  const attendees = record.attendees.flatMap((attendee) =>
    'personId' in attendee ? [attendee.personId] : [],
  );
  const owners = reading.tasks.flatMap((task) => task.assignees);
  const organizer = record.organizerPersonId === null ? [] : [record.organizerPersonId];
  return [...organizer, ...attendees, ...owners].map((id) => `human:${id}`);
}

export async function meetingParts(
  db: Executor,
  screen: ScreenKernel,
  page: Page,
): Promise<MeetingParts | null> {
  if (page.type !== 'meeting') return null;
  const reading = await meetingReading(db, screen.caller.actor, page.id, screen.at);
  if (reading === null) return null;
  const names = await namesOf(db, peopleOf(reading));
  const shown = { reading, names, viewer: { reader: screen.caller.actor, at: screen.at } };
  return {
    band: <Band count={waitingCount(reading)} />,
    rail: (
      <div data-meeting-facts="" class="flex flex-col gap-4">
        <Properties facts={meetingFacts(shown)} />
        <MeetingActions shown={shown} />
      </div>
    ),
    sections: (
      <>
        <Attendees shown={shown} />
        <Recording shown={shown} />
        <Decisions shown={shown} />
        <SuggestedTasks shown={shown} />
        <ConfirmedTasks shown={shown} />
        <Links shown={shown} />
      </>
    ),
  };
}
