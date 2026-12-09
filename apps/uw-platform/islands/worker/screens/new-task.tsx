import { Button, ButtonLink } from '@uw/ui/components/button.tsx';
import { OfflineCommandForm } from '@uw/ui/components/command-form.tsx';
import { EmptyState } from '@uw/ui/components/empty-state.tsx';
import { SelectField, TextAreaField, TextField } from '@uw/ui/components/field.tsx';
import { FormActions, FormShape } from '@uw/ui/shapes/form.tsx';
import { heldAreas, shownTaskFields } from '../offline-eligible.ts';
import type { ScreenContext, Shown } from './context.ts';
import { COLLECTIONS_ENDPOINT, offlinePaths } from './paths.ts';

const SCOPE = 'offline-new-task';

function NewTaskForm(props: { readonly held: readonly string[]; readonly described: boolean }) {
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
      {props.described ? (
        <TextAreaField name="description" label="Description" scope={SCOPE} maxLength={100_000} />
      ) : null}
      <FormActions>
        <ButtonLink href={offlinePaths.tasks}>Cancel</ButtonLink>
        <Button type="submit" variant="primary">
          Save on this device
        </Button>
      </FormActions>
    </OfflineCommandForm>
  );
}

async function describedEverywhere(
  store: ScreenContext['store'],
  held: readonly string[],
): Promise<boolean> {
  const shown = await Promise.all(held.map((area) => shownTaskFields(store, area)));
  return shown.every((fields) => fields.has('description'));
}

export async function newTaskScreen(context: ScreenContext): Promise<Shown> {
  const held = [...heldAreas(context.held)].sort();
  const described = await describedEverywhere(context.store, held);
  const body = (
    <FormShape
      head={{ title: 'New Task', lede: 'Saved on this device and sent when you are back online.' }}
    >
      {held.length === 0 ? (
        <EmptyState title="No area to add a task in" text="This device holds no area yet." />
      ) : (
        <NewTaskForm held={held} described={described} />
      )}
    </FormShape>
  );
  const crumbs = [{ label: 'Tasks', href: offlinePaths.tasks }, { label: 'New Task' }];
  return { title: 'New Task', current: offlinePaths.tasks, crumbs, body };
}
