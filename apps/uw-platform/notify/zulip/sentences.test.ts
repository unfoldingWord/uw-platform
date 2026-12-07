import { describe, expect, it } from 'vitest';
import { POSTING_REASONS } from '@uw/harness';
import { reasonSentence, sentenceFor } from './sentences.ts';

describe('NT-3 every wake the bot posts carries one fixed sentence', () => {
  it('every posting reason has a sentence', () => {
    const missing = [...POSTING_REASONS].filter((reason) => (sentenceFor(reason) ?? '') === '');
    expect(missing).toEqual([]);
    expect(Object.keys(reasonSentence).sort()).toEqual([...POSTING_REASONS].sort());
  });

  it('names a hand-off to a person in its own sentence', () => {
    expect(reasonSentence.handed_to_person).toBe('An item was handed to a person');
  });

  it('has no sentence for a wake the bot never posts', () => {
    expect(sentenceFor('stage_advanced')).toBeNull();
  });
});
