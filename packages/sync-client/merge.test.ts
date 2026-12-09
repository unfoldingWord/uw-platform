import { describe, expect, it } from 'vitest';
import { proposeMerge } from './merge.ts';

const base = ['# Plan', '', 'First line.', '', 'Middle one.', '', 'Second.', '', 'Last line.'].join(
  '\n',
);

describe('a merge proposal', () => {
  it('carries my change onto their text when the two touch different parts', () => {
    const mine = base.replace('First line.', 'First line, mine.');
    const theirs = base.replace('Last line.', 'Last line, theirs.');
    expect(proposeMerge(base, mine, theirs)).toBe(
      base.replace('First line.', 'First line, mine.').replace('Last line.', 'Last line, theirs.'),
    );
  });

  it('is null when both changed the same lines', () => {
    const mine = base.replace('Middle one.', 'Middle, mine.');
    const theirs = base.replace('Middle one.', 'Middle, theirs.');
    expect(proposeMerge(base, mine, theirs)).toBeNull();
  });

  it('is their text when I changed nothing', () => {
    const theirs = base.replace('Second.', 'Second, theirs.');
    expect(proposeMerge(base, base, theirs)).toBe(theirs);
  });
});
