import { Badge } from '@uw/ui/components/badge.tsx';
import { Button } from '@uw/ui/components/button.tsx';
import { PlatformCommandForm } from '@uw/ui/components/command-form.tsx';
import { HumanActionButton } from '@uw/ui/components/human-action.tsx';
import { Section } from '@uw/ui/components/section.tsx';
import type { PersonName } from '../../people/directory.ts';
import type { MeetingReading, MeetingTaskShown } from '../../comms/reading/meeting-page.ts';
import { COLLECTIONS_ENDPOINT } from './collection-edit.tsx';
import { transcriptLinePath } from './comms-paths.ts';
import { pageLink } from './page-shown.ts';
import { commsCommandsPath } from './paths.ts';
import { Person, type Reading } from './person.tsx';

export type Shown = {
  readonly reading: MeetingReading;
  readonly names: ReadonlyMap<string, PersonName>;
  readonly viewer: Reading;
};

const statusWords: Readonly<Record<string, string>> = {
  open: 'To do',
  done: 'Done',
  dismissed: 'Dismissed',
  suggested: 'Suggested',
};

const originWords: Readonly<Record<string, string>> = {
  meeting: 'from the transcript',
  agent: 'suggested by an agent',
  chat: 'from chat',
};

function nameOf(shown: Shown, personId: string | null): string | null {
  return personId === null ? null : (shown.names.get(personId)?.displayName ?? null);
}

export function PersonOf(props: { readonly shown: Shown; readonly personId: string | null }) {
  const person = props.personId === null ? undefined : props.shown.names.get(props.personId);
  return person === undefined ? null : <Person reading={props.shown.viewer} person={person} />;
}

export function plural(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}

function TaskMeta(props: { readonly shown: Shown; readonly task: MeetingTaskShown }) {
  const { task } = props;
  const owners = task.assignees.map((id) => nameOf(props.shown, id) ?? 'Someone');
  const line = task.line;
  return (
    <span class="text-xs text-text-3">
      {owners.length === 0 ? 'No owner yet' : owners.join(', ')}
      {task.due === null ? '' : ` · due ${task.due}`}
      {line === null || task.transcriptPageId === null ? null : (
        <>
          {' · '}
          <a href={transcriptLinePath(task.transcriptPageId, line)} class={pageLink}>
            {`line ${String(line)}`}
          </a>
        </>
      )}
      {task.origin === null ? '' : ` · ${originWords[task.origin] ?? ''}`}
    </span>
  );
}

function ConfirmControls(props: { readonly task: MeetingTaskShown }) {
  const { taskId } = props.task;
  return (
    <span class="flex flex-wrap items-center gap-2">
      <PlatformCommandForm
        endpoint={commsCommandsPath()}
        command="confirm_task"
        scope={taskId}
        done="Confirmed. Reload to see it."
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
        done="Dismissed."
        inline
      >
        <input type="hidden" name="taskId" value={taskId} />
        <Button type="submit" variant="ghost" size="sm" name="command" value="dismiss_task">
          Dismiss
        </Button>
      </PlatformCommandForm>
    </span>
  );
}

function AssignYourself(props: { readonly task: MeetingTaskShown; readonly personId: string }) {
  const scope = `${props.task.taskId}-assignees`;
  return (
    <PlatformCommandForm
      endpoint={COLLECTIONS_ENDPOINT}
      command="set_property"
      scope={scope}
      done="Assigned to you. Reload to confirm it."
      inline
    >
      <input type="hidden" name="collection" value="tasks" />
      <input type="hidden" name="rowId" value={props.task.taskId} />
      <input type="hidden" name="property" value="assignees" />
      <input type="hidden" name="valueKind" value="list" />
      <input type="hidden" name="value.0" value={props.personId} />
      <Button type="submit" variant="ghost" size="sm">
        Assign yourself
      </Button>
    </PlatformCommandForm>
  );
}

function TaskControl(props: { readonly shown: Shown; readonly task: MeetingTaskShown }) {
  const { task, shown } = props;
  if (task.mayConfirm) return <ConfirmControls task={task} />;
  const self = shown.viewer.reader.personId;
  if (task.assignees.length === 0 && shown.reading.canWrite && self !== null) {
    return <AssignYourself task={task} personId={self} />;
  }
  const owners = task.assignees.map((id) => nameOf(shown, id) ?? 'the owner');
  const who =
    owners.length === 0 ? 'The organizer' : `Only ${owners.join(' or ')} or the organizer`;
  return <span class="text-xs text-text-3">{`${who} can confirm this.`}</span>;
}

export function SuggestedTasks(props: { readonly shown: Shown }) {
  const suggested = props.shown.reading.tasks.filter((task) => task.status === 'suggested');
  return (
    <Section
      title="Suggested tasks"
      headingId="tasks"
      tight
      attrs={{ 'data-meeting-section': 'suggested' }}
    >
      {suggested.length === 0 ? <p class="m-0 text-sm text-text-3">No suggested tasks.</p> : null}
      <ul class="m-0 flex list-none flex-col gap-3 p-0">
        {suggested.map((task) => (
          <li
            data-task={task.taskId}
            class="flex flex-wrap items-start justify-between gap-2 border-b border-line-soft pb-3 last:border-b-0"
          >
            <span class="flex min-w-0 flex-col gap-1">
              <span class="text-sm font-semibold text-text">{task.title}</span>
              <TaskMeta shown={props.shown} task={task} />
            </span>
            <TaskControl shown={props.shown} task={task} />
          </li>
        ))}
      </ul>
      <p class="m-0 text-xs text-text-3">
        Suggested tasks stay suggested until their owner or the organizer confirms them.
      </p>
    </Section>
  );
}

export function ConfirmedTasks(props: { readonly shown: Shown }) {
  const kept = props.shown.reading.tasks.filter(
    (task) => task.status !== 'suggested' && task.status !== 'dismissed',
  );
  if (kept.length === 0) return null;
  return (
    <Section title="Confirmed tasks" tight attrs={{ 'data-meeting-section': 'confirmed' }}>
      <ul class="m-0 flex list-none flex-col gap-2 p-0 text-sm">
        {kept.map((task) => (
          <li class="flex flex-wrap items-center justify-between gap-2">
            <span>{task.title}</span>
            <Badge tone="neutral">{statusWords[task.status] ?? task.status}</Badge>
          </li>
        ))}
      </ul>
    </Section>
  );
}
