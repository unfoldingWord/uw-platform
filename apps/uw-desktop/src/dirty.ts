export type DirtyWatch = { readonly check: () => void; readonly dirty: () => boolean };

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
  const check = (): void => {
    const fields = [...document.querySelectorAll<Field>(fieldSelector)];
    const dirty = fields.some(changed);
    if (dirty === last) return;
    last = dirty;
    report(dirty);
  };
  document.addEventListener('input', check, true);
  document.addEventListener('change', check, true);
  return { check, dirty: () => last };
}
