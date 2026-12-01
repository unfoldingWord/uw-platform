import { describe, expect, it } from 'vitest';
import { chatCommandOf, filedTaskOf, lineOf, withoutBotMention, type ChatBot } from './parse.ts';

const bot: ChatBot = { userId: 7001, fullName: 'Platform Bot' };

describe('chat command words addressed to the bot', () => {
  it('CM-3 reads the word after the bot mention and keeps the rest', () => {
    expect(chatCommandOf('@**Platform Bot** task Book the venue', bot)).toEqual({
      word: 'task',
      rest: 'Book the venue',
    });
    expect(chatCommandOf('@**Platform Bot**   Decision:  We meet on Fridays', bot)).toEqual({
      word: 'decision',
      rest: 'We meet on Fridays',
    });
    expect(chatCommandOf('@**Platform Bot** help', bot)).toEqual({ word: 'help', rest: '' });
  });

  it('CM-4 finds no word in approve, in a word not first, or without the bot mention', () => {
    expect(chatCommandOf('@**Platform Bot** approve', bot)).toBeNull();
    expect(chatCommandOf('@**Platform Bot** please task this', bot)).toBeNull();
    expect(chatCommandOf('task Book the venue', bot)).toBeNull();
    expect(chatCommandOf('@**Platform Bot** tasks Book the venue', bot)).toBeNull();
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

describe('the bot mention is matched only for the configured bot', () => {
  it("finds no word after another person's mention and matches the bot only by its id or own name", () => {
    expect(chatCommandOf('@**Ana Lima** task Book the venue', bot)).toBeNull();
    expect(chatCommandOf('@**Ana Lima** task Book the venue cc @**Platform Bot**', bot)).toBeNull();
    expect(chatCommandOf('@**Platform Bot|42** task X', bot)).toBeNull();
    expect(chatCommandOf('@**Platform Bot|7001** task X', bot)).toEqual({
      word: 'task',
      rest: 'X',
    });
    expect(chatCommandOf('@**Platform Bot** task X', { userId: 7001, fullName: null })).toBeNull();
    expect(
      chatCommandOf('@**Platform Bot|7001** task X', { userId: null, fullName: null }),
    ).toBeNull();
    expect(withoutBotMention('@**Ana Lima** the hall is booked', bot)).toBe(
      '@**Ana Lima** the hall is booked',
    );
    expect(withoutBotMention('@**Platform Bot** the hall is booked', bot)).toBe(
      'the hall is booked',
    );
  });
});
