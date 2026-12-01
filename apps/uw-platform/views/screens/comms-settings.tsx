import type { Context } from 'hono';
import type { Principal } from '@uw/contracts';
import type { Executor } from '@uw/db/client';
import { can } from '@uw/core/acl';
import { formatDuration, formatInstant } from '@uw/core/dates';
import { Badge } from '@uw/ui/components/badge.tsx';
import { ListRow, RowList } from '@uw/ui/components/list-row.tsx';
import { Note } from '@uw/ui/components/note.tsx';
import { Section } from '@uw/ui/components/section.tsx';
import { FormShape } from '@uw/ui/shapes/form.tsx';
import { activeCorrelator } from '../../comms/assist/persona.ts';
import { calendarConfigOf } from '../../comms/calendar/config.ts';
import {
  unmatchedRecordings,
  watchedCalendars,
  type UnmatchedRecording,
  type WatchedCalendar,
} from '../../comms/lists/calendars.ts';
import { entityChoices, type EntityChoice } from '../../comms/lists/entities.ts';
import { meetingLines, type MeetingLine } from '../../comms/lists/meeting-lines.ts';
import { zoomConfigOf } from '../../comms/zoom/config.ts';
import type { AppEnv } from '../../deps.ts';
import { zulipConfigOf } from '../../notify/zulip/config.ts';
import {
  AttachForm,
  RetryCopyForm,
  RewatchForm,
  UnwatchForm,
  WatchForm,
} from '../parts/comms-settings-forms.tsx';
import { administers, commsSpec, commsTabs } from '../parts/comms-tabs.ts';
import { recordingWords, syncWords } from '../parts/comms-words.ts';
import { renderScreen, screenKernel, screenRefusal } from '../parts/frame.tsx';
import { areaLabel, everyArea, pageNames } from '../parts/names.ts';
import { commsSettingsPath } from '../parts/paths.ts';
import { namesOf, personIdOf } from '../parts/person.tsx';

const DAY_MS = 86_400_000;
const RECENT_DAYS = 30;
const AHEAD_DAYS = 7;

type Service = {
  readonly name: string;
  readonly on: boolean;
  readonly ready: string;
  readonly missing: string;
};
type Names = Awaited<ReturnType<typeof namesOf>>;

function Services(props: { readonly services: readonly Service[] }) {
  return (
    <Section title="Services">
      <RowList label="Services">
        {props.services.map((service) => (
          <ListRow
            title={service.name}
            meta={service.on ? service.ready : service.missing}
            trail={
              <Badge tone={service.on ? 'success' : 'neutral'}>
                {service.on ? 'Set up' : 'Not set up'}
              </Badge>
            }
          />
        ))}
      </RowList>
    </Section>
  );
}

function syncState(calendar: WatchedCalendar): string {
  if (calendar.paused) return `Paused: the watcher no longer has edit on ${calendar.jdArea}`;
  const at = calendar.lastSyncedAt === null ? '' : ` · ${formatInstant(calendar.lastSyncedAt)}`;
  return `${syncWords[calendar.lastSyncOutcome]}${at}`;
}

function calendarMeta(calendar: WatchedCalendar, names: Names): string {
  const id = personIdOf(calendar.watchedBy);
  const watcher = (id === null ? undefined : names.get(id)?.displayName) ?? 'a person';
  const entity =
    calendar.entityTitle === null
      ? ''
      : ` · meetings belong to ${calendar.entityTitle} unless joined otherwise`;
  return `${calendar.jdArea}${entity} · watched by ${watcher} · ${syncState(calendar)}`;
}

function Calendars(props: {
  readonly calendars: readonly WatchedCalendar[];
  readonly names: Names;
  readonly admin: readonly string[];
  readonly entities: readonly EntityChoice[];
}) {
  return (
    <Section title="Watched calendars">
      {props.calendars.length === 0 ? (
        <Note>No calendar is watched in an area you can read.</Note>
      ) : null}
      <RowList label="Watched calendars">
        {props.calendars.map((calendar) => (
          <ListRow
            title={calendar.label}
            meta={calendarMeta(calendar, props.names)}
            actions={
              calendar.admin ? (
                calendar.paused ? (
                  <RewatchForm calendar={calendar} />
                ) : (
                  <UnwatchForm calendar={calendar} />
                )
              ) : undefined
            }
          />
        ))}
      </RowList>
      {props.admin.length === 0 ? null : (
        <WatchForm areas={props.admin} entities={props.entities} />
      )}
    </Section>
  );
}

function Channels(props: { readonly channels: ReadonlyMap<string, string> }) {
  const mapped = [...props.channels.entries()].sort(([a], [b]) => a.localeCompare(b));
  return (
    <Section title="Channel for each area" sub="Set in platform configuration, not here.">
      {mapped.length === 0 ? <Note>No channel is mapped, because Zulip is not set up.</Note> : null}
      <RowList label="Channel for each area">
        {mapped.map(([area, channel]) => (
          <ListRow title={areaLabel(area)} meta={`#${channel}`} />
        ))}
      </RowList>
    </Section>
  );
}

function recordingMeta(recording: UnmatchedRecording): string {
  const length = formatDuration(recording.recordedTo.getTime() - recording.recordedFrom.getTime());
  const host = recording.hostEmail === null ? '' : ` · hosted by ${recording.hostEmail}`;
  return `${formatInstant(recording.recordedFrom)} · ${length}${host} · no calendar event matched, or two did`;
}

function Recordings(props: {
  readonly recordings: readonly UnmatchedRecording[];
  readonly meetings: readonly MeetingLine[];
}) {
  if (props.recordings.length === 0) return null;
  return (
    <Section title={`Recordings with no meeting · ${String(props.recordings.length)}`}>
      <RowList label="Recordings with no meeting">
        {props.recordings.map((recording) => (
          <ListRow
            title={`Zoom ${recording.fileKind} · ${recordingWords[recording.state]}`}
            meta={recordingMeta(recording)}
            actions={
              <>
                <AttachForm recording={recording} meetings={props.meetings} />
                <RetryCopyForm recording={recording} />
              </>
            }
          />
        ))}
      </RowList>
    </Section>
  );
}

function areasWhere(actor: Principal, at: Date, action: 'write' | 'admin'): string[] {
  return everyArea().filter((area) => can(actor, action, { kind: 'area', area }, at));
}

async function servicesOf(c: Context<AppEnv>): Promise<readonly Service[]> {
  const database = c.get('database');
  const correlator = database === null ? null : await activeCorrelator(database.db);
  return [
    {
      name: 'Zulip',
      on: zulipConfigOf(c.env) !== null,
      ready: 'Bot posts and filing work',
      missing: 'An admin adds the bot in platform configuration',
    },
    {
      name: 'Zoom',
      on: zoomConfigOf(c.env) !== null,
      ready: 'Recordings and transcripts arrive',
      missing: 'An admin adds the Zoom app in platform configuration',
    },
    {
      name: 'Google Calendar',
      on: calendarConfigOf(c.env) !== null,
      ready: 'Watched calendars sync',
      missing: 'An admin adds the service account in platform configuration',
    },
    {
      name: 'Suggesting links and action items',
      on: correlator !== null,
      ready: 'The correlator persona is active',
      missing: 'An admin activates the correlator persona',
    },
  ];
}

async function attachable(db: Executor, actor: Principal, at: Date): Promise<MeetingLine[]> {
  const writable = areasWhere(actor, at, 'write');
  const window = {
    jdArea: null,
    entityPageId: null,
    mine: false,
    from: new Date(at.getTime() - RECENT_DAYS * DAY_MS),
    to: new Date(at.getTime() + AHEAD_DAYS * DAY_MS),
  };
  const lines = await meetingLines(db, actor, window, at);
  return lines.filter((line) => writable.includes(line.jdArea));
}

export async function commsSettingsScreen(c: Context<AppEnv>): Promise<Response> {
  const screen = screenKernel(c);
  const database = c.get('database');
  if (screen === null || database === null) return screenRefusal(c);
  const { actor } = screen.caller;
  const { db } = database;
  const calendars = await watchedCalendars(db, actor, screen.at);
  const recordings = await unmatchedRecordings(db, actor, screen.at);
  const meetings = recordings.length === 0 ? [] : await attachable(db, actor, screen.at);
  const admin = areasWhere(actor, screen.at, 'admin');
  return renderScreen(
    c,
    commsSpec(
      pageNames.commsSettings,
      commsSettingsPath(),
      commsTabs('settings', administers(actor, screen.at)),
    ),
    <FormShape
      head={{
        eyebrow: pageNames.meetings,
        title: 'Comms settings',
        lede: 'Which services are set up, which calendars are watched, and recordings that found no meeting. Area admins change these.',
      }}
    >
      <Services services={await servicesOf(c)} />
      <Calendars
        calendars={calendars}
        names={await namesOf(
          db,
          calendars.map((each) => each.watchedBy),
        )}
        admin={admin}
        entities={admin.length === 0 ? [] : await entityChoices(db, actor, screen.at)}
      />
      <Channels channels={zulipConfigOf(c.env)?.channels ?? new Map()} />
      <Recordings recordings={recordings} meetings={meetings} />
    </FormShape>,
  );
}
