import type { Context } from 'hono';
import { z } from 'zod';
import { jdAreaSchema, type Principal } from '@uw/contracts';
import { readableAreas } from '@uw/core/acl';
import { formatDate, formatInstant, formatMonth, parseDate } from '@uw/core/dates';
import { Badge } from '@uw/ui/components/badge.tsx';
import { ButtonLink } from '@uw/ui/components/button.tsx';
import { EmptyState } from '@uw/ui/components/empty-state.tsx';
import { ListRow, RowList } from '@uw/ui/components/list-row.tsx';
import { Note } from '@uw/ui/components/note.tsx';
import { Section } from '@uw/ui/components/section.tsx';
import { SidePanel } from '@uw/ui/components/side-panel.tsx';
import { ListShape } from '@uw/ui/shapes/list.tsx';
import { calendarConfigOf } from '../../comms/calendar/config.ts';
import { entityChoices } from '../../comms/lists/entities.ts';
import { meetingLines, type MeetingLine } from '../../comms/lists/meeting-lines.ts';
import type { AppEnv } from '../../deps.ts';
import { MeetingFilters, type MeetingAsk } from '../parts/comms-filters.tsx';
import { administers, commsSpec, commsTabs } from '../parts/comms-tabs.ts';
import { counted, recordingWords } from '../parts/comms-words.ts';
import { renderScreen, screenKernel, screenRefusal } from '../parts/frame.tsx';
import { areaLabel, everyArea, pageNames } from '../parts/names.ts';
import { idParam } from '../parts/params.ts';
import { meetingNewPath, meetingsPath, pagePath } from '../parts/paths.ts';

const DAY_MS = 86_400_000;
const PAST_DAYS = 30;
const AHEAD_DAYS = 60;
const monthSchema = z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/);

function askOf(c: Context<AppEnv>, at: Date): MeetingAsk {
  const area = jdAreaSchema.safeParse(c.req.query('area'));
  const month = monthSchema.safeParse(c.req.query('month'));
  const wantsMonth = c.req.query('view') === 'month';
  return {
    area: area.success ? area.data : null,
    entity: idParam(c.req.query('entity')),
    mine: c.req.query('mine') === '1',
    month: wantsMonth ? (month.success ? month.data : formatDate(at).slice(0, 7)) : null,
  };
}

function windowOf(ask: MeetingAsk, at: Date): { readonly from: Date; readonly to: Date } {
  if (ask.month === null) {
    return {
      from: new Date(at.getTime() - PAST_DAYS * DAY_MS),
      to: new Date(at.getTime() + AHEAD_DAYS * DAY_MS),
    };
  }
  const from = parseDate(`${ask.month}-01`);
  const to = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1) - 1);
  return { from, to };
}

function readable(actor: Principal, at: Date): readonly string[] {
  const areas = readableAreas(actor, at);
  return areas.kind === 'all' ? everyArea() : areas.areas;
}

function Chips(props: { readonly line: MeetingLine }) {
  const { line } = props;
  return (
    <span class="flex flex-wrap items-center gap-1">
      {line.recordingState === null ? null : (
        <Badge tone={line.recordingState === 'stored' ? 'success' : 'neutral'}>
          {recordingWords[line.recordingState]}
        </Badge>
      )}
      {line.transcriptPageId === null ? null : <Badge tone="info">Transcript</Badge>}
      {line.suggested === 0 ? null : (
        <Badge tone="person">{counted(line.suggested, 'suggested task', 'suggested tasks')}</Badge>
      )}
    </span>
  );
}

function metaOf(line: MeetingLine): string {
  const entity = line.entityTitle ?? 'Not linked to anything';
  return `${areaLabel(line.jdArea)} · ${entity}`;
}

function peekHref(ask: MeetingAsk, pageId: string): string {
  const query = new URLSearchParams();
  if (ask.area !== null) query.set('area', ask.area);
  if (ask.mine) query.set('mine', '1');
  query.set('peek', pageId);
  return `${meetingsPath()}?${query.toString()}`;
}

function Rows(props: { readonly lines: readonly MeetingLine[]; readonly ask: MeetingAsk }) {
  return (
    <RowList label="Meetings">
      {props.lines.map((line) => (
        <ListRow
          title={line.title}
          href={pagePath(line.pageId)}
          lead={
            <span class="text-sm text-text-3 tabular-nums">
              {formatInstant(new Date(line.startsAt))}
            </span>
          }
          meta={metaOf(line)}
          trail={<Chips line={line} />}
          actions={
            <ButtonLink href={peekHref(props.ask, line.pageId)} size="sm" variant="ghost">
              Open in side panel
            </ButtonLink>
          }
        />
      ))}
    </RowList>
  );
}

function ByDay(props: { readonly lines: readonly MeetingLine[]; readonly ask: MeetingAsk }) {
  const days = [...new Set(props.lines.map((line) => formatDate(new Date(line.startsAt))))].sort();
  return (
    <>
      {days.map((day) => (
        <Section title={day} tight>
          <Rows
            ask={props.ask}
            lines={props.lines.filter((line) => formatDate(new Date(line.startsAt)) === day)}
          />
        </Section>
      ))}
    </>
  );
}

function Peek(props: { readonly line: MeetingLine | undefined }) {
  const { line } = props;
  if (line === undefined) return null;
  return (
    <SidePanel
      id={line.pageId}
      title={line.title}
      closeHref={meetingsPath()}
      openHref={pagePath(line.pageId)}
    >
      <p class="m-0 text-sm text-text-3">{`${formatInstant(new Date(line.startsAt))} · ${metaOf(line)}`}</p>
      <Chips line={line} />
    </SidePanel>
  );
}

function Listing(props: { readonly lines: readonly MeetingLine[]; readonly ask: MeetingAsk }) {
  if (props.lines.length === 0) {
    return (
      <EmptyState
        title="No meetings to show."
        text="No meetings yet. Create one, or watch a calendar in Settings."
      />
    );
  }
  const title = props.ask.month === null ? 'Upcoming and recent' : formatMonth(props.ask.month);
  return (
    <Section title={title} flush>
      {props.ask.month === null ? <Rows {...props} /> : <ByDay {...props} />}
    </Section>
  );
}

export async function meetingsScreen(c: Context<AppEnv>): Promise<Response> {
  const screen = screenKernel(c);
  const database = c.get('database');
  if (screen === null || database === null) return screenRefusal(c);
  const { actor } = screen.caller;
  const ask = askOf(c, screen.at);
  const filter = {
    jdArea: ask.area,
    entityPageId: ask.entity,
    mine: ask.mine,
    ...windowOf(ask, screen.at),
  };
  const lines = await meetingLines(database.db, actor, filter, screen.at);
  const entities = await entityChoices(database.db, actor, screen.at);
  const peek = idParam(c.req.query('peek'));
  const spec = commsSpec(
    pageNames.meetings,
    meetingsPath(),
    commsTabs('meetings', administers(actor, screen.at)),
  );
  const head = {
    title: pageNames.meetings,
    lede: 'Meetings in the areas you can read. Calendar times win: a meeting moved in Google Calendar moves here on the next sync.',
    actions: (
      <ButtonLink href={meetingNewPath()} variant="human">
        New meeting
      </ButtonLink>
    ),
  };
  return renderScreen(
    c,
    spec,
    <ListShape
      head={head}
      filters={<MeetingFilters ask={ask} areas={readable(actor, screen.at)} entities={entities} />}
      peek={peek === null ? undefined : <Peek line={lines.find((line) => line.pageId === peek)} />}
    >
      {calendarConfigOf(c.env) === null ? (
        <Note>Calendar is not set up, so meetings come only from Zoom and from this screen.</Note>
      ) : null}
      <Listing lines={lines} ask={ask} />
    </ListShape>,
  );
}
