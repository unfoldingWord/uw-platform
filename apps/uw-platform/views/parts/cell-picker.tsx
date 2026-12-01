import type { Child } from 'hono/jsx';
import { buttonClass } from '@uw/ui/components/button.tsx';
import { Icon } from '@uw/ui/components/icon.tsx';
import { Popover } from '@uw/ui/components/menu.tsx';
import type { Choice } from './collection-edit.tsx';
import type { PersonChips } from './person.tsx';

const reveal =
  'shrink-0 opacity-0 transition-opacity motion-reveal focus-visible:opacity-100 group-focus-within/cell:opacity-100 group-hover/cell:opacity-100 pointer-coarse:opacity-100';

export function CellPicker(props: {
  readonly id: string;
  readonly label: string;
  readonly shown: Child;
  readonly editor: Child;
}) {
  return (
    <span class="group/cell flex min-w-0 items-center gap-1">
      <span class="min-w-0 flex-1">{props.shown}</span>
      <button
        type="button"
        popovertarget={props.id}
        aria-label={props.label}
        title={props.label}
        class={`${buttonClass('ghost', 'sm', true)} ${reveal}`}
      >
        <Icon name="pen" size={1} />
      </button>
      <Popover id={props.id} label={props.label} role="dialog" wide>
        <div class="flex flex-col gap-3 p-3">{props.editor}</div>
      </Popover>
    </span>
  );
}

export function currentChoices(value: unknown, chips: PersonChips): readonly Choice[] {
  const list = Array.isArray(value) ? value : value === null || value === undefined ? [] : [value];
  return list.flatMap((item): Choice[] => {
    if (typeof item === 'object' && item !== null && 'id' in item && 'title' in item) {
      return [{ value: String(item.id), label: String(item.title) }];
    }
    return typeof item === 'string' ? [{ value: item, label: chips.get(item)?.name ?? item }] : [];
  });
}

export function merged(choices: readonly Choice[], current: readonly Choice[]): readonly Choice[] {
  const known = new Set(choices.map((choice) => choice.value));
  return [...choices, ...current.filter((choice) => !known.has(choice.value))];
}
