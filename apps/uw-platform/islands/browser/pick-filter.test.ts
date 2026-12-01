import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { wirePickFilter } from './pick-filter.ts';

const markup = `<fieldset data-pick>
  <input data-pick-filter type="search">
  <label data-pick-choice><input type="checkbox">ana.mendez@unfoldingword.org</label>
  <label data-pick-choice><input type="checkbox">ben.tan@unfoldingword.org</label>
  <label data-pick-choice><input type="checkbox">bethany.ode@unfoldingword.org</label>
</fieldset>`;

function typed(words: string): readonly string[] {
  const dom = new JSDOM(`<!DOCTYPE html><body>${markup}</body>`);
  const { document } = dom.window;
  wirePickFilter(document);
  const input = document.querySelector('input[data-pick-filter]') as HTMLInputElement;
  input.value = words;
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  return [...document.querySelectorAll('[data-pick-choice]:not([hidden])')].map((choice) =>
    (choice.textContent ?? '').trim(),
  );
}

describe('filtering a long list of choices in a picker', () => {
  it('keeps only the choices whose text holds what was typed, ignoring case', () => {
    expect(typed('BE')).toEqual(['ben.tan@unfoldingword.org', 'bethany.ode@unfoldingword.org']);
  });

  it('shows every choice again when the filter is cleared', () => {
    expect(typed('  ')).toHaveLength(3);
  });
});
