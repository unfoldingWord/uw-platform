import { describe, expect, it } from 'vitest';
import { checklistItems, checklistOf, toggledItem } from './checklist.ts';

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

  it('ticks the item at its place in reading order and leaves every other line alone', () => {
    const toggled = toggledItem(body, 1, true);
    expect(toggled.ok && toggled.markdown.split('\n')[3]).toBe('- [x] Two green deploys');
    expect(toggled.ok && toggled.markdown.split('\n')[6]).toBe('- [ ] inside a code block');
    const last = toggledItem(body, 3, true);
    expect(last.ok && last.markdown.split('\n')[8]).toBe('* [x] Retire the bastion');
  });

  it('unticks a done item, keeping its numbering', () => {
    const toggled = toggledItem(body, 2, false);
    expect(toggled.ok && toggled.markdown.split('\n')[4]).toBe('  1. [ ] nested and numbered');
  });

  it('refuses an item that is already in the state asked for, or that is not there', () => {
    expect(toggledItem(body, 0, true)).toEqual({ ok: false, reason: 'stale_version' });
    expect(toggledItem(body, 9, true)).toEqual({ ok: false, reason: 'row_not_found' });
  });
});
