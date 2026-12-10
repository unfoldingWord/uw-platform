export function setOutcome(form: Element, text: string): void {
  const region = form.querySelector('[data-outcome]');
  if (region !== null) region.textContent = text;
}

export function goBusy(form: Element): readonly Element[] {
  form.setAttribute('aria-busy', 'true');
  const buttons = [...form.querySelectorAll('button[type="submit"], button:not([type])')];
  const quiet = buttons.filter((button) => button.getAttribute('aria-disabled') !== 'true');
  for (const button of quiet) button.setAttribute('aria-disabled', 'true');
  return quiet;
}

export function settle(form: Element, quieted: readonly Element[]): void {
  form.removeAttribute('aria-busy');
  for (const button of quieted) button.removeAttribute('aria-disabled');
}

export function fieldsOf(form: Element): ReadonlyMap<string, string> {
  const named = [...form.querySelectorAll('input[name], textarea[name], select[name]')];
  return new Map(
    named.map((control) => [
      control.getAttribute('name') ?? '',
      (control as Element & { readonly value: string }).value,
    ]),
  );
}
