import { Button } from '@uw/ui/components/button.tsx';
import { SelectField } from '@uw/ui/components/field.tsx';
import { SegmentedControl } from '@uw/ui/components/segmented-control.tsx';
import type { EntityChoice } from '../../comms/lists/entities.ts';
import { areaLabel } from './names.ts';
import { intakePath, meetingsPath } from './paths.ts';

const ANY = 'any';

export type MeetingAsk = {
  readonly area: string | null;
  readonly entity: string | null;
  readonly mine: boolean;
  readonly month: string | null;
};

const checkbox = 'rounded-sm outline-offset-2 outline-accent-text focus-visible:outline-2';

export function MeetingFilters(props: {
  readonly ask: MeetingAsk;
  readonly areas: readonly string[];
  readonly entities: readonly EntityChoice[];
}) {
  const { ask } = props;
  return (
    <form method="get" action={meetingsPath()} class="flex flex-wrap items-end gap-3">
      <SelectField
        name="area"
        label="Area"
        scope="meetings"
        choices={[
          { value: ANY, label: 'All areas' },
          ...props.areas.map((area) => ({ value: area, label: areaLabel(area) })),
        ]}
        selected={ask.area ?? ANY}
      />
      <SelectField
        name="entity"
        label="Belongs to"
        scope="meetings"
        choices={[
          { value: ANY, label: 'Anything' },
          ...props.entities.map((each) => ({ value: each.pageId, label: each.title })),
        ]}
        selected={ask.entity ?? ANY}
      />
      <label class="flex min-h-size-5 items-center gap-2 text-sm text-text">
        <input type="checkbox" name="mine" value="1" checked={ask.mine} class={checkbox} />
        Only meetings you organize
      </label>
      <SegmentedControl
        name="view"
        legend="Show as"
        choices={[
          { value: 'list', label: 'List' },
          { value: 'month', label: 'Month' },
        ]}
        selected={ask.month === null ? 'list' : 'month'}
      />
      <Button type="submit">Show</Button>
    </form>
  );
}

export function KindFilter(props: { readonly kind: string | null }) {
  return (
    <form method="get" action={intakePath()} class="flex flex-wrap items-end gap-3">
      <SegmentedControl
        name="kind"
        legend="Kind"
        choices={[
          { value: ANY, label: 'All' },
          { value: 'request', label: 'Requests' },
          { value: 'idea', label: 'Ideas' },
        ]}
        selected={props.kind ?? ANY}
      />
      <Button type="submit">Show</Button>
    </form>
  );
}
