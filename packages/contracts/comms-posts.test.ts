import { describe, expect, it } from 'vitest';
import {
  channelNoticeText,
  channelSentenceKeySchema,
  channelSentences,
  platformPathSchema,
} from './comms-posts.ts';

describe('CM-2 a channel notice is one fixed sentence and a link', () => {
  it('CM-2 every channel sentence key has fixed text', () => {
    expect(Object.keys(channelSentences)).toEqual([...channelSentenceKeySchema.options]);
    for (const sentence of Object.values(channelSentences)) {
      expect(sentence).toMatch(/^[A-Z][^!{}$<>]*\.$/);
    }
  });

  it('CM-2 formats a notice as the sentence, a space and the platform link', () => {
    expect(channelNoticeText('filed_task', 'https://uw.example.org', '/pages/abc')).toBe(
      'Filed as a suggested task. https://uw.example.org/pages/abc',
    );
  });

  it.each(['/meetings', '/pages/00000000-0000-4000-8000-000000254001', '/meetings?view=month'])(
    'CM-2 takes the platform-relative path %s',
    (path) => {
      expect(platformPathSchema.safeParse(path).success).toBe(true);
    },
  );

  it.each(['https://evil.example', '//evil.example/x', 'meetings', '/a b', '/x\nsecret'])(
    'CM-2 refuses %j as a path',
    (path) => {
      expect(platformPathSchema.safeParse(path).success).toBe(false);
    },
  );
});
