import { Button } from '@uw/ui/components/button.tsx';
import { PlatformCommandForm } from '@uw/ui/components/command-form.tsx';
import { Disclosure } from '@uw/ui/components/disclosure.tsx';
import { SelectField, TextField } from '@uw/ui/components/field.tsx';
import type { WatchedCalendar, UnmatchedRecording } from '../../comms/lists/calendars.ts';
import type { EntityChoice } from '../../comms/lists/entities.ts';
import type { MeetingLine } from '../../comms/lists/meeting-lines.ts';
import { areaLabel } from './names.ts';
import { commsCommandsPath } from './paths.ts';

const ENDPOINT = commsCommandsPath();
const NONE = '';

export function WatchForm(props: {
  readonly areas: readonly string[];
  readonly entities: readonly EntityChoice[];
}) {
  const scope = 'watch-calendar';
  return (
    <Disclosure summary="Watch a calendar" open={false}>
      <PlatformCommandForm endpoint={ENDPOINT} command="watch_calendar" scope={scope}>
        <TextField
          name="googleCalendarId"
          label="Google Calendar id"
          scope={scope}
          required
          maxLength={254}
          hint="Share the calendar with the platform's service account first."
        />
        <TextField name="label" label="Name" scope={scope} required maxLength={200} />
        <SelectField
          name="jdArea"
          label="Area"
          scope={scope}
          choices={props.areas.map((area) => ({ value: area, label: areaLabel(area) }))}
        />
        <SelectField
          name="entityPageId"
          label="Meetings belong to"
          scope={scope}
          choices={[
            { value: NONE, label: 'Nothing unless joined otherwise' },
            ...props.entities.map((each) => ({ value: each.pageId, label: each.title })),
          ]}
        />
        <Button type="submit" variant="primary">
          Watch
        </Button>
      </PlatformCommandForm>
    </Disclosure>
  );
}

export function UnwatchForm(props: { readonly calendar: WatchedCalendar }) {
  const { calendar } = props;
  return (
    <PlatformCommandForm
      endpoint={ENDPOINT}
      command="unwatch_calendar"
      scope={calendar.sourceId}
      inline
    >
      <input type="hidden" name="sourceId" value={calendar.sourceId} />
      <Button type="submit" size="sm" variant="ghost">
        Stop watching
      </Button>
    </PlatformCommandForm>
  );
}

export function RewatchForm(props: { readonly calendar: WatchedCalendar }) {
  const { calendar } = props;
  return (
    <PlatformCommandForm
      endpoint={ENDPOINT}
      command="watch_calendar"
      scope={`rewatch-${calendar.sourceId}`}
      inline
    >
      <input type="hidden" name="googleCalendarId" value={calendar.googleCalendarId} />
      <input type="hidden" name="label" value={calendar.label} />
      <input type="hidden" name="jdArea" value={calendar.jdArea} />
      <input type="hidden" name="entityPageId" value={calendar.entityPageId ?? NONE} />
      <Button type="submit" size="sm">
        Watch it yourself
      </Button>
    </PlatformCommandForm>
  );
}

export function AttachForm(props: {
  readonly recording: UnmatchedRecording;
  readonly meetings: readonly MeetingLine[];
}) {
  const { recording } = props;
  const scope = `attach-${recording.recordingId}`;
  if (props.meetings.length === 0) {
    return <span class="text-sm text-text-3">No meeting in an area you edit to attach it to.</span>;
  }
  return (
    <PlatformCommandForm endpoint={ENDPOINT} command="attach_recording" scope={scope} inline>
      <input type="hidden" name="recordingId" value={recording.recordingId} />
      <SelectField
        name="meetingPageId"
        label="Meeting"
        scope={scope}
        choices={props.meetings.map((meeting) => ({ value: meeting.pageId, label: meeting.title }))}
      />
      <Button type="submit" size="sm">
        Attach to a meeting
      </Button>
    </PlatformCommandForm>
  );
}

export function RetryCopyForm(props: { readonly recording: UnmatchedRecording }) {
  const { recording } = props;
  if (recording.state !== 'failed') return null;
  return (
    <PlatformCommandForm
      endpoint={ENDPOINT}
      command="retry_recording_copy"
      scope={`retry-${recording.recordingId}`}
      inline
    >
      <input type="hidden" name="recordingId" value={recording.recordingId} />
      <Button type="submit" size="sm" variant="ghost">
        Retry copy
      </Button>
    </PlatformCommandForm>
  );
}
