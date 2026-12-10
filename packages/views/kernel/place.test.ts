import { describe, expect, it } from 'vitest';
import { placeOf, placeSchema } from './place.ts';

describe('the URL is read once into a Place', () => {
  it('reads every asked value from the query', () => {
    const url = new URL(
      'https://uw.example/collections/tasks?cursor=40&month=2026-11&peek=a&back=%2Fwiki&saved=3&refused=stale',
    );
    expect(placeOf(url, 'view-1')).toEqual({
      cursor: '40',
      month: '2026-11',
      peek: 'a',
      back: '/wiki',
      saved: '3',
      refused: 'stale',
      viewId: 'view-1',
    });
  });

  it('gives null for every value not asked', () => {
    expect(placeOf(new URL('https://uw.example/'), null)).toEqual({
      cursor: null,
      month: null,
      peek: null,
      back: null,
      saved: null,
      refused: null,
      viewId: null,
    });
  });

  it('refuses a place with a field it does not know', () => {
    const place = placeOf(new URL('https://uw.example/'), null);
    expect(placeSchema.safeParse({ ...place, as: 'text' }).success).toBe(false);
  });
});
