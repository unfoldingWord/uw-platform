import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { wireFreshOnRestore } from './restored-page.ts';

function rig(app: boolean) {
  const dom = new JSDOM('<!DOCTYPE html><body></body>');
  if (app) Object.assign(dom.window, { isTauri: true });
  const reloads: string[] = [];
  wireFreshOnRestore(dom.window as unknown as Window, () => reloads.push('reload'));
  const show = (persisted: boolean): void => {
    dom.window.dispatchEvent(new dom.window.PageTransitionEvent('pageshow', { persisted }));
  };
  return { reloads, show };
}

describe('OF a live page in the desktop app is never shown stale from the back/forward cache', () => {
  it('reloads a page restored from the back/forward cache', () => {
    const world = rig(true);
    world.show(true);
    expect(world.reloads).toEqual(['reload']);
  });

  it('leaves a page shown by a normal load alone', () => {
    const world = rig(true);
    world.show(false);
    expect(world.reloads).toEqual([]);
  });

  it('leaves a restored page alone in a browser outside the app', () => {
    const world = rig(false);
    world.show(true);
    expect(world.reloads).toEqual([]);
  });
});
