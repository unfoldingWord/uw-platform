import { describe, expect, it } from 'vitest';
import { chatCommandOf, filedTaskOf, lineOf } from './parse.ts';

describe('chat command words addressed to the bot', () => {
  it('CM-3 reads the word after the bot mention and keeps the rest', () => {
    expect(chatCommandOf('@**Platform Bot** task Book the venue')).toEqual({
      word: 'task',
      rest: 'Book the venue',
    });
    expect(chatCommandOf('@**Platform Bot**   Decision:  We meet on Fridays')).toEqual({
      word: 'decision',
      rest: 'We meet on Fridays',
    });
    expect(chatCommandOf('@**Platform Bot** help')).toEqual({ word: 'help', rest: '' });
  });

  it('CM-4 finds no word in approve, in a word not first, or without the bot mention', () => {
    expect(chatCommandOf('@**Platform Bot** approve')).toBeNull();
    expect(chatCommandOf('@**Platform Bot** please task this')).toBeNull();
    expect(chatCommandOf('task Book the venue')).toBeNull();
    expect(chatCommandOf('@**Platform Bot** tasks Book the venue')).toBeNull();
  });

  it('reads an owner mention and a due date out of a task, never guessing a date', () => {
    expect(filedTaskOf('Book the venue @**Ana Lima** due 2026-12-01')).toEqual({
      title: 'Book the venue',
      ownerName: 'Ana Lima',
      due: '2026-12-01',
    });
    expect(filedTaskOf('Call @_**Ana Lima|42** due 2026-13-40')).toEqual({
      title: 'Call due 2026-13-40',
      ownerName: 'Ana Lima',
      due: null,
    });
    expect(filedTaskOf('  ')).toEqual({ title: '', ownerName: null, due: null });
  });

  it('keeps a captured line on one line and bounded', () => {
    expect(lineOf('We meet\n\n on   Fridays')).toBe('We meet on Fridays');
    expect(lineOf('x'.repeat(2000))).toHaveLength(1000);
  });
});
