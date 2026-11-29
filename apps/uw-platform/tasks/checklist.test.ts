import { describe, expect, it } from 'vitest';
import { checklistItems, checklistOf, tickable, toggledItem } from './checklist.ts';

const body = [
  'Point Hyperdrive at the tunnel.',
  '',
  '- [x] Create the tunnel',
  '- [ ] Two green deploys',
  '  1. [X] nested and numbered',
  '```',
  '- [ ] inside a code block',
  '```',
  '* [ ] Retire the bastion',
].join('\n');

const quoted = '> - [ ] quoted\n\n- [ ] actual';
const deep = '- outer\n\n    - [ ] four spaces in\n- [x] after';

function lines(markdown: string): readonly string[] {
  return markdown.split('\n');
}

describe('a checklist written in a task description', () => {
  it('counts the task-list items done and in all, ignoring code blocks', () => {
    expect(checklistOf(body)).toEqual({ done: 2, total: 4 });
    expect(checklistOf('No list here.')).toEqual({ done: 0, total: 0 });
  });

  it('names each item by its words, to label its checkbox', () => {
    expect(checklistItems(body)).toEqual([
      'Create the tunnel',
      'Two green deploys',
      'nested and numbered',
      'Retire the bastion',
    ]);
  });

  it('finds the items Markdown renders, in a quotation and nested four spaces in', () => {
    expect(checklistItems(quoted)).toEqual(['quoted', 'actual']);
    expect(checklistItems(deep)).toEqual(['four spaces in', 'after']);
  });

  it('ticks the item at its place in reading order and leaves every other line alone', () => {
    const toggled = toggledItem(body, 1, true);
    expect(toggled.ok && lines(toggled.markdown)[3]).toBe('- [x] Two green deploys');
    expect(toggled.ok && lines(toggled.markdown)[6]).toBe('- [ ] inside a code block');
    const last = toggledItem(body, 3, true);
    expect(last.ok && lines(last.markdown)[8]).toBe('* [x] Retire the bastion');
  });

  it('ticks the quoted item without touching the one after it', () => {
    const toggled = toggledItem(quoted, 0, true);
    expect(toggled.ok && toggled.markdown).toBe('> - [x] quoted\n\n- [ ] actual');
    const nested = toggledItem(deep, 0, true);
    expect(nested.ok && lines(nested.markdown)[2]).toBe('    - [x] four spaces in');
  });

  it('unticks a done item, keeping its numbering', () => {
    const toggled = toggledItem(body, 2, false);
    expect(toggled.ok && lines(toggled.markdown)[4]).toBe('  1. [ ] nested and numbered');
  });

  it('refuses an item that is already in the state asked for, or that is not there', () => {
    expect(toggledItem(body, 0, true)).toEqual({ ok: false, reason: 'stale_version' });
    expect(toggledItem(body, 9, true)).toEqual({ ok: false, reason: 'row_not_found' });
  });
});

describe('when a checklist can be ticked on the page', () => {
  it('can be ticked only when the page shows exactly its items, and no more than 500', () => {
    expect(tickable(body, 4)).toBe(true);
    expect(tickable(body, 5)).toBe(false);
    expect(tickable('No list here.', 0)).toBe(false);
    const long = Array.from({ length: 501 }, (_, n) => `- [ ] item ${String(n)}`).join('\n');
    expect(tickable(long, 501)).toBe(false);
  });

  it('cannot be ticked when a footnote moves an item out of reading order', () => {
    const footnote = 'See[^1]\n\n[^1]: - [ ] in footnote\n\n- [ ] real';
    expect(tickable(footnote, 2)).toBe(false);
  });

  it('cannot be ticked when the description writes a checkbox of its own in HTML', () => {
    const raw = '<input type="checkbox">\n\n[^z]: - [ ] hidden footnote item';
    expect(tickable(raw, 1)).toBe(false);
    expect(tickable('Before <INPUT type=checkbox> after\n\n- [ ] one', 2)).toBe(false);
  });
});
