import type { Context } from 'hono';
import type { Principal } from '@uw/contracts';
import { can } from '@uw/core/acl';
import { formatDate } from '@uw/core/dates';
import { Button, ButtonLink } from '@uw/ui/components/button.tsx';
import { PlatformCommandForm } from '@uw/ui/components/command-form.tsx';
import { SelectField, TextField } from '@uw/ui/components/field.tsx';
import { Note } from '@uw/ui/components/note.tsx';
import { FormActions, FormShape } from '@uw/ui/shapes/form.tsx';
import { calendarConfigOf } from '../../comms/calendar/config.ts';
import { watchedCalendars, type WatchedCalendar } from '../../comms/lists/calendars.ts';
import { entityChoices, type EntityChoice } from '../../comms/lists/entities.ts';
import type { AppEnv } from '../../deps.ts';
import { administers, commsSpec, commsTabs } from '../parts/comms-tabs.ts';
import { renderScreen, screenKernel, screenRefusal } from '../parts/frame.tsx';
import { areaLabel, everyArea, pageNames } from '../parts/names.ts';
import { commsCommandsPath, meetingNewPath, meetingsPath } from '../parts/paths.ts';

const SCOPE = 'meeting-new';
const COMMAND = 'create_meeting';
const NONE = '';

type Choices = {
  readonly areas: readonly string[];
  readonly entities: readonly EntityChoice[];
  readonly calendars: readonly WatchedCalendar[];
  readonly calendarWired: boolean;
  readonly day: string;
};

function writableAreas(actor: Principal, at: Date): readonly string[] {
  return everyArea().filter((area) => can(actor, 'write', { kind: 'area', area }, at));
}

function CalendarChoice(props: { readonly choices: Choices }) {
  const { calendars, calendarWired, areas } = props.choices;
  const usable = calendarWired ? calendars.filter((each) => !each.paused) : [];
  const missing = areas.filter((area) => !usable.some((each) => each.jdArea === area));
  return (
    <>
      {usable.length === 0 ? null : (
        <SelectField
          name="calendarSourceId"
          label="Also create the calendar event"
          scope={SCOPE}
          choices={[
            { value: NONE, label: 'No, only this platform' },
            ...usable.map((each) => ({
              value: each.sourceId,
              label: `${each.label} (watched for ${each.jdArea})`,
            })),
          ]}
          hint="For scheduling, the calendar wins: a later change in Google Calendar updates this meeting."
        />
      )}
      {missing.map((area) => (
        <Note>{`Calendar is not set up for ${area}.`}</Note>
      ))}
    </>
  );
}

function WhenFields(props: { readonly day: string }) {
  return (
    <>
      <TextField
        name="date"
        label="Date"
        scope={SCOPE}
        value={props.day}
        required
        maxLength={10}
        hint="A calendar date, year first."
      />
      <TextField
        name="starts"
        label="Starts"
        scope={SCOPE}
        required
        maxLength={5}
        hint="24-hour time, such as 14:30."
      />
      <TextField name="ends" label="Ends" scope={SCOPE} required maxLength={5} />
      <TextField
        name="timeZone"
        label="Time zone"
        scope={SCOPE}
        value="UTC"
        required
        maxLength={64}
        hint="A zone name such as America/New_York."
      />
    </>
  );
}

function MeetingForm(props: { readonly choices: Choices }) {
  const { choices } = props;
  return (
    <PlatformCommandForm endpoint={commsCommandsPath()} command={COMMAND} scope={SCOPE} stacked>
      <input type="hidden" name="pageId" value={crypto.randomUUID()} />
      <TextField name="title" label="Title" scope={SCOPE} required maxLength={200} />
      <SelectField
        name="jdArea"
        label="Area"
        scope={SCOPE}
        choices={choices.areas.map((area) => ({ value: area, label: areaLabel(area) }))}
      />
      <SelectField
        name="entityPageId"
        label="Belongs to"
        scope={SCOPE}
        choices={[
          { value: NONE, label: 'Nothing yet' },
          ...choices.entities.map((each) => ({ value: each.pageId, label: each.title })),
        ]}
      />
      <WhenFields day={choices.day} />
      <TextField
        name="guestEmails"
        label="Attendees"
        scope={SCOPE}
        maxLength={4000}
        hint="Email addresses separated by commas. Guests outside the directory are invited by email and appear on the page as guests."
      />
      <CalendarChoice choices={choices} />
      <FormActions>
        <ButtonLink href={meetingsPath()} variant="ghost">
          Cancel
        </ButtonLink>
        <Button type="submit" variant="human">
          Create meeting
        </Button>
      </FormActions>
    </PlatformCommandForm>
  );
}

export async function meetingNewScreen(c: Context<AppEnv>): Promise<Response> {
  const screen = screenKernel(c);
  const database = c.get('database');
  if (screen === null || database === null) return screenRefusal(c);
  const { actor } = screen.caller;
  const areas = writableAreas(actor, screen.at);
  const choices: Choices = {
    areas,
    entities: await entityChoices(database.db, actor, screen.at),
    calendars: (await watchedCalendars(database.db, actor, screen.at)).filter((each) =>
      areas.includes(each.jdArea),
    ),
    calendarWired: calendarConfigOf(c.env) !== null,
    day: formatDate(screen.at),
  };
  const tabs = commsTabs('meetings', administers(actor, screen.at));
  return renderScreen(
    c,
    commsSpec(pageNames.meetingNew, meetingNewPath(), tabs),
    <FormShape
      head={{
        eyebrow: pageNames.meetings,
        title: pageNames.meetingNew,
        lede: 'A meeting gets its own page: the agenda you write, then the recording, transcript and tasks once it happens.',
      }}
    >
      {areas.length === 0 ? (
        <Note>
          You can create a meeting only in an area you edit. Ask an admin of the area for edit.
        </Note>
      ) : (
        <MeetingForm choices={choices} />
      )}
    </FormShape>,
  );
}
