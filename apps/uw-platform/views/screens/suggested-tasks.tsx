import type { Context } from 'hono';
import { Button, ButtonLink } from '@uw/ui/components/button.tsx';
import { PlatformCommandForm } from '@uw/ui/components/command-form.tsx';
import { EmptyState } from '@uw/ui/components/empty-state.tsx';
import { HumanActionButton } from '@uw/ui/components/human-action.tsx';
import { ListRow, RowList } from '@uw/ui/components/list-row.tsx';
import { Note } from '@uw/ui/components/note.tsx';
import { Section } from '@uw/ui/components/section.tsx';
import { ListShape } from '@uw/ui/shapes/list.tsx';
import { suggestedTasksFor, type SuggestedLine } from '../../comms/lists/suggested-tasks.ts';
import type { AppEnv } from '../../deps.ts';
import { administers, commsSpec, commsTabs } from '../parts/comms-tabs.ts';
import { counted, originWords } from '../parts/comms-words.ts';
import { renderScreen, screenKernel, screenRefusal } from '../parts/frame.tsx';
import { pageLink } from '../parts/page-shown.ts';
import { areaLabel, pageNames } from '../parts/names.ts';
import {
  collectionRowPath,
  commsCommandsPath,
  pagePath,
  suggestedTasksPath,
} from '../parts/paths.ts';
import { namesOf } from '../parts/person.tsx';

type Names = Awaited<ReturnType<typeof namesOf>>;

function ownersOf(line: SuggestedLine, names: Names, personId: string | null): string {
  if (line.assignees.length === 0) return areaLabel(line.jdArea);
  return line.assignees
    .map((id) => (id === personId ? 'You' : (names.get(id)?.displayName ?? 'Someone')))
    .join(', ');
}

function Origin(props: { readonly origin: string | null; readonly first: boolean }) {
  if (props.origin === null) return null;
  return <span>{props.first ? props.origin : `· ${props.origin}`}</span>;
}

function Source(props: { readonly line: SuggestedLine }) {
  const { line } = props;
  const origin = line.origin === null ? null : originWords[line.origin];
  const where =
    line.meetingPageId === null ? null : (
      <a href={pagePath(line.meetingPageId)} class={pageLink}>
        {line.meetingTitle ?? 'the meeting'}
      </a>
    );
  const at =
    line.transcriptPageId === null || line.line === null ? null : (
      <a
        href={`${pagePath(line.transcriptPageId)}#line-${String(line.line)}`}
        class={pageLink}
      >{`line ${String(line.line)}`}</a>
    );
  return (
    <span class="flex flex-wrap items-center gap-1">
      {line.organizer ? <span>You organized this meeting ·</span> : null}
      {where}
      {at === null ? null : <span>, </span>}
      {at}
      <Origin origin={origin} first={!line.organizer && where === null && at === null} />
    </span>
  );
}

function Meta(props: {
  readonly line: SuggestedLine;
  readonly names: Names;
  readonly personId: string | null;
}) {
  const { line } = props;
  const due = line.due === null ? '' : ` · due ${line.due}`;
  return (
    <span class="flex flex-col gap-1">
      <span>{`${ownersOf(line, props.names, props.personId)}${due}`}</span>
      <Source line={line} />
      {line.excerpt === null ? null : <q class="text-text-2">{line.excerpt}</q>}
    </span>
  );
}

function Decide(props: { readonly line: SuggestedLine }) {
  const { taskId } = props.line;
  return (
    <span class="flex flex-wrap items-center gap-2">
      <PlatformCommandForm
        endpoint={commsCommandsPath()}
        command="confirm_task"
        scope={taskId}
        inline
      >
        <input type="hidden" name="taskId" value={taskId} />
        <HumanActionButton
          itemId={taskId}
          label="Confirm"
          name="command"
          value="confirm_task"
          quiet
        />
      </PlatformCommandForm>
      <PlatformCommandForm
        endpoint={commsCommandsPath()}
        command="dismiss_task"
        scope={taskId}
        inline
      >
        <input type="hidden" name="taskId" value={taskId} />
        <Button type="submit" size="sm" variant="ghost">
          Dismiss
        </Button>
      </PlatformCommandForm>
    </span>
  );
}

type Listed = {
  readonly lines: readonly SuggestedLine[];
  readonly names: Names;
  readonly personId: string | null;
};

function Mine(props: Listed) {
  if (props.lines.length === 0) return null;
  return (
    <Section title={`For you to confirm · ${String(props.lines.length)}`} flush>
      <RowList label="Suggested tasks for you to confirm">
        {props.lines.map((line) => (
          <ListRow
            title={line.title}
            meta={<Meta line={line} names={props.names} personId={props.personId} />}
            actions={<Decide line={line} />}
          />
        ))}
      </RowList>
    </Section>
  );
}

function Unassigned(props: Listed) {
  if (props.lines.length === 0) return null;
  return (
    <Section title={`No owner yet, in areas you edit · ${String(props.lines.length)}`} flush>
      <RowList label="Suggested tasks with no owner">
        {props.lines.map((line) => (
          <ListRow
            title={line.title}
            meta={<Meta line={line} names={props.names} personId={props.personId} />}
            actions={
              <ButtonLink href={collectionRowPath('tasks', line.taskId)} size="sm">
                Assign yourself
              </ButtonLink>
            }
          />
        ))}
      </RowList>
    </Section>
  );
}

export async function suggestedTasksScreen(c: Context<AppEnv>): Promise<Response> {
  const screen = screenKernel(c);
  const database = c.get('database');
  if (screen === null || database === null) return screenRefusal(c);
  const { actor } = screen.caller;
  const { mine, unassigned } = await suggestedTasksFor(database.db, actor, screen.at);
  const names = await namesOf(
    database.db,
    [...mine, ...unassigned].flatMap((line) => line.assignees.map((id) => `human:${id}`)),
  );
  const tabs = commsTabs('suggested', administers(actor, screen.at), {
    links: 0,
    suggested: mine.length,
  });
  const listed = { names, personId: actor.personId };
  return renderScreen(
    c,
    commsSpec(pageNames.suggestedTasks, suggestedTasksPath(), tabs),
    <ListShape
      head={{
        eyebrow: pageNames.meetings,
        title: pageNames.suggestedTasks,
        lede:
          mine.length === 0
            ? 'Tasks filed from meetings, chat and agents.'
            : `${counted(mine.length, 'suggested task waits', 'suggested tasks wait')} for you to confirm.`,
      }}
    >
      {mine.length === 0 && unassigned.length === 0 ? (
        <EmptyState
          title="No suggested tasks wait for you"
          text="A task filed from a meeting, from chat or by an agent appears here for its owner."
        />
      ) : null}
      <Mine lines={mine} {...listed} />
      <Unassigned lines={unassigned} {...listed} />
      <Note>
        A suggested task becomes a commitment only when its owner, or the meeting’s organizer,
        confirms it. Agents cannot confirm.
      </Note>
    </ListShape>,
  );
}
