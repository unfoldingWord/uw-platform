import type { Context } from 'hono';
import { jdAreaSchema, type Principal } from '@uw/contracts';
import { readableAreas } from '@uw/core/acl';
import { formatInstant } from '@uw/core/dates';
import { Badge } from '@uw/ui/components/badge.tsx';
import { Button } from '@uw/ui/components/button.tsx';
import { PlatformCommandForm } from '@uw/ui/components/command-form.tsx';
import { ListRow, RowList } from '@uw/ui/components/list-row.tsx';
import { Note } from '@uw/ui/components/note.tsx';
import { SubHeading } from '@uw/ui/components/section.tsx';
import { SidePanel } from '@uw/ui/components/side-panel.tsx';
import { ListShape } from '@uw/ui/shapes/list.tsx';
import { channelChecksFor, type StoredChannelCheck } from '../../comms/chat/drift.ts';
import {
  differencesOf,
  latestChannelCounts,
  type ChannelCount,
} from '../../comms/lists/channel-status.ts';
import type { AppEnv } from '../../deps.ts';
import { zulipConfigOf } from '../../notify/zulip/config.ts';
import { personNames } from '../../people/directory.ts';
import { administers, commsSpec, commsTabs } from '../parts/comms-tabs.ts';
import { channelWords, counted } from '../parts/comms-words.ts';
import { renderScreen, screenKernel, screenRefusal } from '../parts/frame.tsx';
import { areaLabel, pageNames } from '../parts/names.ts';
import { commsChannelsPath, commsCommandsPath } from '../parts/paths.ts';

type AreaRow = {
  readonly jdArea: string;
  readonly channel: string | null;
  readonly count: ChannelCount | undefined;
};

type Detail = {
  readonly check: StoredChannelCheck;
  readonly names: readonly string[];
};

function outcomeWords(row: AreaRow): string {
  if (row.count === undefined) return row.channel === null ? 'Not mapped' : 'Not checked yet';
  const differences = differencesOf(row.count);
  if (differences > 0) return counted(differences, 'difference', 'differences');
  return channelWords[row.count.outcome];
}

function metaOf(row: AreaRow): string {
  const channel = row.channel === null ? 'No channel mapped' : `#${row.channel}`;
  return row.count === undefined
    ? channel
    : `${channel} · checked ${formatInstant(row.count.checkedAt)}`;
}

function Rows(props: { readonly rows: readonly AreaRow[]; readonly peek: string | null }) {
  return (
    <RowList label="Channels">
      {props.rows.map((row) => (
        <ListRow
          title={areaLabel(row.jdArea)}
          href={`${commsChannelsPath()}?peek=${row.jdArea}`}
          selected={props.peek === row.jdArea}
          meta={metaOf(row)}
          trail={
            <Badge tone={row.count?.outcome === 'in_step' ? 'success' : 'neutral'}>
              {outcomeWords(row)}
            </Badge>
          }
        />
      ))}
    </RowList>
  );
}

function Names(props: {
  readonly detail: Detail;
  readonly area: string;
  readonly channel: string;
}) {
  const { detail, area, channel } = props;
  return (
    <>
      <SubHeading
        title={`Can read ${area} but not in #${channel} · ${String(detail.names.length)}`}
      />
      <ul class="m-0 flex list-none flex-col gap-1 p-0">
        {detail.names.map((name) => (
          <li>{name}</li>
        ))}
      </ul>
      <SubHeading
        title={`In #${channel} without read on ${area} · ${String(detail.check.membersWithoutRead.length)}`}
      />
      <ul class="m-0 flex list-none flex-col gap-1 p-0">
        {detail.check.membersWithoutRead.map((email) => (
          <li>{email}</li>
        ))}
      </ul>
    </>
  );
}

function CheckNow(props: { readonly area: string }) {
  return (
    <PlatformCommandForm
      endpoint={commsCommandsPath()}
      command="check_channel_now"
      scope={props.area}
      inline
    >
      <input type="hidden" name="jdArea" value={props.area} />
      <Button type="submit">Check now</Button>
    </PlatformCommandForm>
  );
}

function Peek(props: { readonly row: AreaRow | undefined; readonly detail: Detail | null }) {
  const { row, detail } = props;
  if (row === undefined) return null;
  const channel = row.channel ?? 'no channel';
  return (
    <SidePanel
      id={row.jdArea}
      title={`#${channel} · ${areaLabel(row.jdArea)}`}
      closeHref={commsChannelsPath()}
    >
      <p class="m-0">{outcomeWords(row)}</p>
      {detail === null ? (
        <Note>{`Only an admin of ${row.jdArea} sees who differs.`}</Note>
      ) : (
        <>
          <Names detail={detail} area={row.jdArea} channel={channel} />
          <Note>Change membership in Zulip. The platform does not change it.</Note>
          <CheckNow area={row.jdArea} />
        </>
      )}
    </SidePanel>
  );
}

function shownAreas(actor: Principal, at: Date, known: readonly string[]): string[] {
  const readable = readableAreas(actor, at);
  if (readable.kind === 'some') return [...readable.areas];
  return [...new Set(known)].sort();
}

async function detailOf(
  c: Context<AppEnv>,
  actor: Principal,
  area: string,
  at: Date,
): Promise<Detail | null> {
  const database = c.get('database');
  if (database === null) return null;
  const checks = await channelChecksFor(database.db, actor, area, at);
  const check = checks?.[0];
  if (checks === null || check === undefined || actor.kind !== 'person') return null;
  const people = await personNames(database.db, check.readersMissing);
  return {
    check,
    names: check.readersMissing.map(
      (id) => people.get(id)?.displayName ?? 'Someone not in the directory',
    ),
  };
}

export async function commsChannelsScreen(c: Context<AppEnv>): Promise<Response> {
  const screen = screenKernel(c);
  const database = c.get('database');
  if (screen === null || database === null) return screenRefusal(c);
  const { actor } = screen.caller;
  const mapped: ReadonlyMap<string, string> = zulipConfigOf(c.env)?.channels ?? new Map();
  const counts = new Map(
    (await latestChannelCounts(database.db)).map((count) => [count.jdArea, count]),
  );
  const known = [...mapped.keys(), ...counts.keys()];
  const rows = shownAreas(actor, screen.at, known).map((jdArea) => ({
    jdArea,
    channel: mapped.get(jdArea) ?? null,
    count: counts.get(jdArea),
  }));
  const peek = jdAreaSchema.safeParse(c.req.query('peek'));
  const opened = peek.success ? rows.find((row) => row.jdArea === peek.data) : undefined;
  const detail = opened === undefined ? null : await detailOf(c, actor, opened.jdArea, screen.at);
  return renderScreen(
    c,
    commsSpec(
      pageNames.commsChannels,
      commsChannelsPath(),
      commsTabs('channels', administers(actor, screen.at)),
    ),
    <ListShape
      head={{
        eyebrow: pageNames.meetings,
        title: pageNames.commsChannels,
        lede: 'Whether each area’s Zulip channel holds exactly the people who can read the area. Checked every night and when an admin asks. People who are not admins of an area see only its count.',
      }}
      peek={opened === undefined ? undefined : <Peek row={opened} detail={detail} />}
    >
      {zulipConfigOf(c.env) === null ? (
        <Note>Zulip is not set up, so no channel is mapped or checked.</Note>
      ) : null}
      <Rows rows={rows} peek={opened === undefined ? null : opened.jdArea} />
    </ListShape>,
  );
}
