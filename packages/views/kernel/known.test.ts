import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  known,
  knownSchema,
  knownStates,
  needsConnection,
  noneKnown,
  notOnThisComputer,
} from './known.ts';

const count = knownSchema(z.number().int());

describe('a fact the copy may lack is Known, in one of four closed states', () => {
  it('names exactly the four states', () => {
    expect(knownStates).toEqual(['known', 'none', 'needs_connection', 'not_on_this_computer']);
  });

  it.each([
    ['known', known(3)],
    ['none', noneKnown],
    ['needs_connection', needsConnection],
    ['not_on_this_computer', notOnThisComputer],
  ])('parses the %s state', (_state, value) => {
    expect(count.parse(value)).toEqual(value);
  });

  it.each([
    ['an unknown state', { state: 'guessed', value: 3 }],
    ['a known state without its value', { state: 'known' }],
    ['a known value of the wrong type', { state: 'known', value: 'three' }],
    ['a value on a state that has none', { state: 'none', value: 3 }],
    ['a function as the value', { state: 'known', value: () => 3 }],
  ])('refuses %s', (_name, value) => {
    expect(count.safeParse(value).success).toBe(false);
  });
});
