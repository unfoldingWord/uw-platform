import { Button } from '@uw/ui/components/button.tsx';
import { PlatformCommandForm } from '@uw/ui/components/command-form.tsx';
import { FormRow, SelectField, TextField } from '@uw/ui/components/field.tsx';
import { COLLECTIONS_ENDPOINT } from './collection-edit.tsx';
import { areaLabel } from './names.ts';

export function TaskQuickAdd(props: {
  readonly scope: string;
  readonly areas: readonly string[];
  readonly area: string | null;
  readonly project?: string | undefined;
}) {
  if (props.areas.length === 0) return null;
  const chosen =
    props.area !== null && props.areas.includes(props.area) ? props.area : (props.areas[0] ?? '');
  const scope = `quick-${props.scope}`;
  return (
    <PlatformCommandForm
      endpoint={COLLECTIONS_ENDPOINT}
      command="create_row"
      scope={scope}
      done="Added"
    >
      <input type="hidden" name="collection" value="tasks" />
      <input type="hidden" name="rowId" value={crypto.randomUUID()} />
      {props.project === undefined ? null : (
        <input type="hidden" name="values.project" value={props.project} />
      )}
      <FormRow hint={{ name: 'title', scope, text: 'Assigned to you. Change it on the task.' }}>
        <TextField
          name="title"
          label="New task"
          scope={scope}
          maxLength={200}
          required
          placeholder="What needs doing"
          hintBelowRow
        />
        <SelectField
          name="jdArea"
          label="Area"
          scope={scope}
          selected={chosen}
          choices={props.areas.map((area) => ({ value: area, label: areaLabel(area) }))}
        />
        <Button type="submit" variant="primary" icon="plus">
          Add task
        </Button>
      </FormRow>
    </PlatformCommandForm>
  );
}
