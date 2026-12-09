import { Button, ButtonLink } from '@uw/ui/components/button.tsx';
import { OfflineCommandForm } from '@uw/ui/components/command-form.tsx';
import { EmptyState } from '@uw/ui/components/empty-state.tsx';
import { SelectField, TextAreaField, TextField } from '@uw/ui/components/field.tsx';
import { FormActions, FormShape } from '@uw/ui/shapes/form.tsx';
import type { ScreenContext, Shown } from './context.ts';
import { COLLECTIONS_ENDPOINT, offlinePaths } from './paths.ts';

const SCOPE = 'offline-new-task';

function NewTaskForm(props: { readonly held: readonly string[] }) {
  const areas = props.held.map((area) => ({ value: area, label: area }));
  return (
    <OfflineCommandForm
      command="create_row"
      endpoint={COLLECTIONS_ENDPOINT}
      scope={SCOPE}
      go={offlinePaths.reconnect}
    >
      <SelectField name="jdArea" label="Area" scope={SCOPE} choices={areas} />
      <TextField name="title" label="Title" scope={SCOPE} maxLength={200} required />
      <TextAreaField name="description" label="Description" scope={SCOPE} maxLength={100_000} />
      <FormActions>
        <ButtonLink href={offlinePaths.tasks}>Cancel</ButtonLink>
        <Button type="submit" variant="primary">
          Save on this device
        </Button>
      </FormActions>
    </OfflineCommandForm>
  );
}

export function newTaskScreen(context: ScreenContext): Promise<Shown> {
  const held = [...context.held].sort();
  const body = (
    <FormShape
      head={{ title: 'New Task', lede: 'Saved on this device and sent when you are back online.' }}
    >
      {held.length === 0 ? (
        <EmptyState title="No area to add a task in" text="This device holds no area yet." />
      ) : (
        <NewTaskForm held={held} />
      )}
    </FormShape>
  );
  const crumbs = [{ label: 'Tasks', href: offlinePaths.tasks }, { label: 'New Task' }];
  return Promise.resolve({ title: 'New Task', current: offlinePaths.tasks, crumbs, body });
}
