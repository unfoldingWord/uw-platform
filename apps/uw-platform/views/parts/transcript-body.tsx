import type { Child } from 'hono/jsx';
import type { Page, TranscriptLine } from '@uw/contracts';
import { formatDuration, formatInstant } from '@uw/core/dates';
import type { Executor } from '@uw/db/client';
import { Button } from '@uw/ui/components/button.tsx';
import { PlatformCommandForm } from '@uw/ui/components/command-form.tsx';
import { Note } from '@uw/ui/components/note.tsx';
import { SelectField, TextField } from '@uw/ui/components/field.tsx';
import { initialsOf } from '@uw/ui/components/person-chip.tsx';
import { DocumentShape } from '@uw/ui/shapes/document.tsx';
import type { PersonName } from '../../people/directory.ts';
import { transcriptReading, type TranscriptReading } from '../../comms/reading/transcript-page.ts';
import { transcriptLinePath } from './comms-paths.ts';
import type { ScreenKernel } from './frame.tsx';
import { Properties, type Fact } from './page-read.tsx';
import { pageLink } from './page-shown.ts';
import { commsCommandsPath, pagePath } from './paths.ts';
import { namesOf, Person, type Reading } from './person.tsx';

export type TranscriptShown = {
  readonly reading: TranscriptReading;
  readonly names: ReadonlyMap<string, PersonName>;
  readonly viewer: Reading;
  readonly chosen: number | null;
  readonly transcriptPageId: string;
};

const SECOND_MS = 1000;
const MAX_TITLE = 200;
const avatar =
  'grid size-size-5 shrink-0 place-items-center rounded-full bg-accent-soft text-xs font-heavy text-accent-text';

function speakerName(shown: TranscriptShown, label: string): string {
  const mapped = shown.reading.frontmatter.speakers.find((speaker) => speaker.label === label);
  const personId = mapped?.personId ?? null;
  return personId === null ? label : (shown.names.get(personId)?.displayName ?? label);
}

function personChoices(shown: TranscriptShown) {
  return [{ value: '', label: 'No one' }, ...shown.reading.choices];
}

function SuggestFields(props: { readonly shown: TranscriptShown; readonly scope: string }) {
  const { scope } = props;
  return (
    <>
      <TextField name="title" label="Action item" scope={scope} maxLength={MAX_TITLE} required />
      <SelectField
        name="ownerPersonId"
        label="Owner"
        scope={scope}
        choices={personChoices(props.shown)}
      />
      <TextField
        name="due"
        label="Due"
        scope={scope}
        maxLength={10}
        hint="A calendar date, year first."
      />
    </>
  );
}

function LineForms(props: { readonly shown: TranscriptShown; readonly line: TranscriptLine }) {
  const { shown, line } = props;
  const scope = `${shown.transcriptPageId}-${String(line.n)}`;
  const fields = (
    <>
      <input type="hidden" name="transcriptPageId" value={shown.transcriptPageId} />
      <input type="hidden" name="line" value={String(line.n)} />
    </>
  );
  return (
    <div data-line-actions="" class="flex flex-col gap-3 rounded-md border border-line p-3">
      <PlatformCommandForm
        endpoint={commsCommandsPath()}
        command="suggest_task_from_line"
        scope={scope}
        done="Suggested. It waits for its owner on the meeting page."
      >
        {fields}
        <SuggestFields shown={shown} scope={scope} />
        <Button type="submit" size="sm" name="command" value="suggest_task_from_line">
          Suggest as action item
        </Button>
      </PlatformCommandForm>
      <PlatformCommandForm
        endpoint={commsCommandsPath()}
        command="capture_line_as_decision"
        scope={scope}
        done="Captured on the meeting page."
        inline
      >
        {fields}
        <Button type="submit" size="sm" name="command" value="capture_line_as_decision">
          Capture as decision
        </Button>
      </PlatformCommandForm>
    </div>
  );
}

function LineRow(props: {
  readonly shown: TranscriptShown;
  readonly line: TranscriptLine;
  readonly first: boolean;
}) {
  const { shown, line } = props;
  const name = speakerName(shown, line.speaker);
  const chosen = shown.chosen === line.n;
  const n = String(line.n);
  return (
    <li
      id={`line-${n}`}
      data-transcript-line=""
      data-chosen={chosen ? '' : undefined}
      class={`flex items-start gap-3 rounded-md p-2 ${chosen ? 'bg-accent-soft' : ''}`}
    >
      <a
        href={`#line-${n}`}
        aria-label={`Link to line ${n}`}
        class="font-mono text-xs text-text-3 no-underline outline-offset-2 outline-accent-text hover:underline focus-visible:outline-2"
      >
        {n}
      </a>
      <span aria-hidden="true" class={props.first ? avatar : `${avatar} invisible`}>
        {initialsOf(name)}
      </span>
      <div class="flex min-w-0 flex-col gap-1">
        <span class="flex flex-wrap items-baseline gap-2 text-sm">
          {props.first ? (
            <span class="font-semibold text-text">{name}</span>
          ) : (
            <span class="sr-only">{name}</span>
          )}
          <span class="font-mono text-xs text-text-3">{line.at}</span>
          {shown.reading.canWrite && !chosen ? (
            <a
              href={transcriptLinePath(shown.transcriptPageId, line.n)}
              class={`${pageLink} text-xs`}
            >
              {`Act on line ${n}`}
            </a>
          ) : null}
        </span>
        <span class="text-sm text-text">{line.text}</span>
        {chosen && shown.reading.canWrite ? <LineForms shown={shown} line={line} /> : null}
      </div>
    </li>
  );
}

function MapSpeaker(props: { readonly shown: TranscriptShown; readonly label: string }) {
  const scope = `${props.shown.transcriptPageId}-${props.label}`;
  return (
    <PlatformCommandForm
      endpoint={commsCommandsPath()}
      command="map_speaker"
      scope={scope}
      done="Mapped. Reload to see it."
    >
      <input type="hidden" name="transcriptPageId" value={props.shown.transcriptPageId} />
      <input type="hidden" name="label" value={props.label} />
      <SelectField
        name="personId"
        label={`${props.label} is`}
        scope={scope}
        choices={personChoices(props.shown)}
      />
      <Button type="submit" size="sm" name="command" value="map_speaker">
        Map speaker
      </Button>
    </PlatformCommandForm>
  );
}

function Speakers(props: { readonly shown: TranscriptShown }) {
  const { shown } = props;
  return (
    <span class="flex flex-col gap-2">
      {shown.reading.frontmatter.speakers.map((speaker) => {
        const person = speaker.personId === null ? undefined : shown.names.get(speaker.personId);
        if (person !== undefined) return <Person reading={shown.viewer} person={person} />;
        if (!shown.reading.canWrite) return <span>{speaker.label}</span>;
        return <MapSpeaker shown={shown} label={speaker.label} />;
      })}
      <span class="text-xs text-text-3">
        Speakers are matched to people only by a person. The words never change.
      </span>
    </span>
  );
}

function transcriptFacts(shown: TranscriptShown): Fact[] {
  const { frontmatter, meetingTitle, recording, lines } = shown.reading;
  const duration = formatDuration(frontmatter.durationSeconds * SECOND_MS);
  return [
    {
      label: 'Meeting',
      value: (
        <a href={pagePath(frontmatter.meeting)} class={pageLink}>
          {meetingTitle ?? 'The meeting'}
        </a>
      ),
    },
    {
      label: 'Recording',
      value: `${duration} · ${recording === 'stored' ? 'stored' : 'not stored'}`,
    },
    { label: 'Speakers', value: <Speakers shown={shown} /> },
    {
      label: 'Source',
      value: `Zoom · recorded ${formatInstant(new Date(frontmatter.recordedAt))}`,
    },
    { label: 'Lines', value: String(lines.length) },
  ];
}

export function TranscriptBody(props: {
  readonly shown: TranscriptShown;
  readonly page: Page;
  readonly eyebrow: string;
  readonly band: Child;
  readonly rail: Child;
}) {
  const { shown } = props;
  const lines = shown.reading.lines;
  return (
    <DocumentShape
      band={props.band}
      head={{ eyebrow: props.eyebrow, title: props.page.title }}
      rail={
        <>
          <div data-transcript-facts="">
            <Properties facts={transcriptFacts(shown)} />
          </div>
          {props.rail}
        </>
      }
    >
      <div data-transcript-fixed="">
        <Note>This transcript is the record Zoom produced and cannot be edited.</Note>
      </div>
      <ol class="m-0 flex list-none flex-col gap-1 p-0">
        {lines.map((line, index) => (
          <LineRow shown={shown} line={line} first={lines[index - 1]?.speaker !== line.speaker} />
        ))}
      </ol>
    </DocumentShape>
  );
}

export async function transcriptParts(
  db: Executor,
  screen: ScreenKernel,
  page: Page,
  chosen: number | null,
): Promise<TranscriptShown | null> {
  if (page.type !== 'transcript') return null;
  const reading = await transcriptReading(db, screen.caller.actor, page, screen.at);
  if (reading === null) return null;
  const mapped = reading.frontmatter.speakers.flatMap((speaker) =>
    speaker.personId === null ? [] : [speaker.personId],
  );
  const names = await namesOf(
    db,
    [...mapped, ...reading.people].map((id) => `human:${id}`),
  );
  const viewer = { reader: screen.caller.actor, at: screen.at };
  return { reading, names, viewer, chosen, transcriptPageId: page.id };
}
