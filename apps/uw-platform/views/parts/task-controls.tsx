import type { PropertyDefinition, SelectOption } from '@uw/contracts';
import { Button } from '@uw/ui/components/button.tsx';
import { PlatformCommandForm } from '@uw/ui/components/command-form.tsx';
import { SegmentedControl } from '@uw/ui/components/segmented-control.tsx';
import { TaskCheck, TaskMark } from '@uw/ui/components/task-check.tsx';
import { COLLECTIONS_ENDPOINT } from './collection-edit.tsx';
import { mayChange, propertyNamed, textOf, type TaskScene } from './task-scene.ts';

const SWITCHED = ['open', 'in_progress', 'review', 'done'];
const FINISHED = new Set(['done', 'dismissed']);

function StatusFields(props: { readonly scene: TaskScene }) {
  return (
    <>
      <input type="hidden" name="collection" value={props.scene.stored.definition.key} />
      <input type="hidden" name="rowId" value={props.scene.row.id} />
      <input type="hidden" name="property" value="status" />
      <input type="hidden" name="valueKind" value="single" />
    </>
  );
}

function statusOptions(property: PropertyDefinition | undefined): readonly SelectOption[] {
  return property?.config.type === 'status' ? property.config.options : [];
}

function statusOf(scene: TaskScene): string {
  return textOf(scene.row, 'status');
}

export type CheckedRow = {
  readonly collection: string;
  readonly rowId: string;
  readonly title: string;
  readonly status: string;
  readonly writable: boolean;
};

export function RowCheck(props: {
  readonly row: CheckedRow;
  readonly large?: boolean | undefined;
}) {
  const { row } = props;
  const done = FINISHED.has(row.status);
  const title = row.title === '' ? 'Untitled' : row.title;
  if (!row.writable) {
    return <TaskMark done={done} suggested={row.status === 'suggested'} large={props.large} />;
  }
  return (
    <PlatformCommandForm
      endpoint={COLLECTIONS_ENDPOINT}
      command="set_property"
      scope={`complete-${row.rowId}`}
      done={done ? 'Reopened' : 'Completed'}
      inline
    >
      <input type="hidden" name="collection" value={row.collection} />
      <input type="hidden" name="rowId" value={row.rowId} />
      <input type="hidden" name="property" value="status" />
      <input type="hidden" name="valueKind" value="single" />
      <input type="hidden" name="value" value={done ? 'open' : 'done'} />
      <TaskCheck
        done={done}
        large={props.large}
        label={done ? `Reopen ${title}` : `Mark ${title} complete`}
      />
    </PlatformCommandForm>
  );
}

export function CompleteForm(props: {
  readonly scene: TaskScene;
  readonly large?: boolean | undefined;
}) {
  const { scene } = props;
  const row = {
    collection: scene.stored.definition.key,
    rowId: scene.row.id,
    title: scene.row.title,
    status: statusOf(scene),
    writable: mayChange(scene, propertyNamed(scene, 'status')),
  };
  return <RowCheck row={row} large={props.large} />;
}

export function SuggestedButtons(props: { readonly collection: string; readonly rowId: string }) {
  return (
    <div class="flex flex-wrap items-center gap-2">
      {[
        { value: 'open', label: 'Confirm', variant: 'human' as const },
        { value: 'dismissed', label: 'Dismiss', variant: 'ghost' as const },
      ].map((choice) => (
        <PlatformCommandForm
          endpoint={COLLECTIONS_ENDPOINT}
          command="set_property"
          scope={`${choice.value}-${props.rowId}`}
          done={choice.value === 'open' ? 'Confirmed' : 'Dismissed'}
          inline
        >
          <input type="hidden" name="collection" value={props.collection} />
          <input type="hidden" name="rowId" value={props.rowId} />
          <input type="hidden" name="property" value="status" />
          <input type="hidden" name="valueKind" value="single" />
          <input type="hidden" name="value" value={choice.value} />
          <Button type="submit" variant={choice.variant} size="sm">
            {choice.label}
          </Button>
        </PlatformCommandForm>
      ))}
    </div>
  );
}

export function StatusSwitch(props: { readonly scene: TaskScene }) {
  const { scene } = props;
  const property = propertyNamed(scene, 'status');
  const current = statusOf(scene);
  if (!mayChange(scene, property)) return null;
  if (current === 'suggested') {
    return <SuggestedButtons collection={scene.stored.definition.key} rowId={scene.row.id} />;
  }
  const choices = statusOptions(property)
    .filter((option) => SWITCHED.includes(option.id) || option.id === current)
    .map((option) => ({ value: option.id, label: option.name }));
  return (
    <PlatformCommandForm
      endpoint={COLLECTIONS_ENDPOINT}
      command="set_property"
      scope={`status-${scene.row.id}`}
      done="Saved"
      autosubmit
      inline
    >
      <StatusFields scene={scene} />
      <SegmentedControl name="value" legend="Status" choices={choices} selected={current} />
      <span class="sr-only focus-within:not-sr-only">
        <Button type="submit" variant="human" size="sm">
          Save status
        </Button>
      </span>
    </PlatformCommandForm>
  );
}
