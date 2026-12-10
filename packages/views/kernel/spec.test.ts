import { describe, expect, it } from 'vitest';
import { screenSpecDataSchema } from './spec.ts';

const spec = {
  title: '01.12 Strategic Intents',
  current: '/wiki',
  code: '01',
  crumbs: [{ label: 'Pages & Wiki', href: '/wiki' }, { label: '01.12 Strategic Intents' }],
  tabs: [{ label: 'Page', href: '/pages/a', current: true, count: 2 }],
  branch: { under: '/wiki', items: [{ label: 'Innovation', href: '/pages/b', depth: 1 }] },
};

describe('a screen spec is plain data each host turns into its own frame', () => {
  it('parses a full spec', () => {
    expect(screenSpecDataSchema.parse(spec)).toEqual(spec);
  });

  it('parses a spec with only a title, a current item and crumbs', () => {
    const bare = { title: 'Today', current: '/', crumbs: [] };
    expect(screenSpecDataSchema.parse(bare)).toEqual(bare);
  });

  it.each([
    ['a function', { ...spec, title: () => 'Today' }],
    ['a Date', { ...spec, code: new Date(0) }],
    ['a field the frame does not know', { ...spec, live: { screen: 'flow' } }],
    ['a crumb with markup', { ...spec, crumbs: [{ label: 'x', html: '<b>x</b>' }] }],
  ])('refuses %s', (_name, value) => {
    expect(screenSpecDataSchema.safeParse(value).success).toBe(false);
  });
});
