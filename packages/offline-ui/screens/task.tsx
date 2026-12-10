import { raw } from 'hono/html';
import { taskStatusSchema, type SyncCollectionProperty, type SyncTask } from '@uw/contracts';
import { Button } from '@uw/ui/components/button.tsx';
import { OfflineCommandForm } from '@uw/ui/components/command-form.tsx';
import { Disclosure } from '@uw/ui/components/disclosure.tsx';
import { SelectField, TextAreaField, TextField } from '@uw/ui/components/field.tsx';
import { FactList } from '@uw/ui/components/kanban-card.tsx';
import { reasonText } from '@uw/ui/components/text.ts';
import { DocumentShape } from '@uw/ui/shapes/document.tsx';
import { taskValue } from '@uw/sync-client/conflict';
import { changeableHere, OFFLINE_TASK_FIELDS } from '../offline-eligible.ts';
import { CommentForm, Comments } from './comments.tsx';
import { nameOf, type ScreenContext } from './context.ts';
import { markdownHtml } from './markdown.ts';
import { ReadOnlyNote } from './page.tsx';
import { COLLECTIONS_ENDPOINT } from './paths.ts';
import { optionsOf } from './values.ts';

function statusChoices(properties: readonly SyncCollectionProperty[]) {
  const status = properties.find((property) => property.key === 'status');
  const names = status === undefined ? new Map<string, string>() : optionsOf(status);
  return taskStatusSchema.options.map((value) => ({
    value,
    label: names.get(value) ?? reasonText(value),
  }));
}

function Facts(props: { readonly context: ScreenContext; readonly task: SyncTask }) {
  const { context, task } = props;
  const people = (task.assignees ?? []).map((id) => nameOf(context, id)).join(', ');
  const facts = [
    { label: 'Status', value: reasonText(task.status ?? '') },
    { label: 'Due', value: task.due ?? 'No date' },
    { label: 'Priority', value: reasonText(task.priority ?? '') },
    { label: 'Assignees', value: people === '' ? 'Nobody' : people },
    { label: 'Area', value: task.jdArea },
  ];
  return <FactList facts={facts} roomy />;
}

function seenValues(task: SyncTask): string {
  const shown = OFFLINE_TASK_FIELDS.map((property) => [property, taskValue(task, property)]);
  return JSON.stringify(Object.fromEntries(shown.filter(([, value]) => value !== undefined)));
}

function TaskFields(props: {
  readonly task: SyncTask;
  readonly properties: readonly SyncCollectionProperty[];
}) {
  const { task } = props;
  return (
    <>
      <TextField name="title" label="Title" scope={task.id} value={task.title} maxLength={200} />
      {task.status === undefined ? null : (
        <SelectField
          name="status"
          label="Status"
          scope={task.id}
          choices={statusChoices(props.properties)}
          selected={task.status}
        />
      )}
      {task.due === undefined ? null : (
        <TextField
          name="due"
          label="Due"
          scope={task.id}
          value={task.due ?? ''}
          maxLength={10}
          hint="A day, written as year, month and day, such as 2027-01-31."
        />
      )}
      {task.description === undefined ? null : (
        <TextAreaField
          name="description"
          label="Description"
          scope={task.id}
          value={task.description}
          maxLength={100_000}
        />
      )}
    </>
  );
}

function EditTask(props: {
  readonly task: SyncTask;
  readonly properties: readonly SyncCollectionProperty[];
}) {
  const { task } = props;
  return (
    <Disclosure summary="Edit this task" open={false}>
      <OfflineCommandForm command="set_property" endpoint={COLLECTIONS_ENDPOINT} scope={task.id}>
        <input type="hidden" name="rowId" value={task.id} />
        <input type="hidden" name="base" value={seenValues(task)} />
        <TaskFields task={task} properties={props.properties} />
        <div>
          <Button type="submit" variant="primary">
            Save on this device
          </Button>
        </div>
      </OfflineCommandForm>
    </Disclosure>
  );
}

export async function taskDocument(
  context: ScreenContext,
  task: SyncTask,
  properties: readonly SyncCollectionProperty[],
) {
  const comments = await context.store.listByIndex('task_comments_by_task', task.id);
  const changeable = changeableHere(context.held, task.jdArea);
  return (
    <DocumentShape
      head={{ title: task.title, eyebrow: task.jdArea }}
      rail={<Facts context={context} task={task} />}
    >
      <div data-page-body="">{raw(markdownHtml(task.description ?? ''))}</div>
      {changeable ? <EditTask task={task} properties={properties} /> : <ReadOnlyNote />}
      <Comments context={context} comments={comments} />
      {changeable ? (
        <CommentForm
          command="comment_task"
          endpoint={COLLECTIONS_ENDPOINT}
          target={{ name: 'taskId', id: task.id }}
        />
      ) : null}
    </DocumentShape>
  );
}
