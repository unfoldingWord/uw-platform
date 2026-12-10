export type DirtyWatch = {
  readonly check: () => void;
  readonly dirty: () => boolean;
  readonly changed: () => readonly Element[];
};

type Field = Element & {
  readonly type?: string;
  readonly value?: string;
  readonly defaultValue?: string;
  readonly checked?: boolean;
  readonly defaultChecked?: boolean;
};

const fieldSelector = 'input:not([type="hidden"]), textarea, select';

function optionsChanged(field: Element): boolean {
  const options = [...field.querySelectorAll('option')];
  const chosen = options.findIndex((option) => option.defaultSelected);
  const shown = options.findIndex((option) => option.selected);
  return shown !== Math.max(chosen, 0);
}

function changed(field: Field): boolean {
  if (field.tagName === 'SELECT') return optionsChanged(field);
  if (field.type === 'checkbox' || field.type === 'radio') {
    return field.checked !== field.defaultChecked;
  }
  return field.value !== field.defaultValue;
}

export function watchDirty(document: Document, report: (dirty: boolean) => void): DirtyWatch {
  let last = false;
  const changedFields = (): Field[] =>
    [...document.querySelectorAll<Field>(fieldSelector)].filter(changed);
  const check = (): void => {
    const dirty = changedFields().length > 0;
    if (dirty === last) return;
    last = dirty;
    report(dirty);
  };
  document.addEventListener('input', check, true);
  document.addEventListener('change', check, true);
  return { check, dirty: () => last, changed: changedFields };
}
