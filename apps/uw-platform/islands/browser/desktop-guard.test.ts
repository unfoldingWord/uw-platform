import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { HELD_OFFLINE_TEXT, wireDesktopGuard } from './desktop-guard.ts';

const page = `<!DOCTYPE html><body>
<form id="with-outcome" action="/pages/1/edit" method="post"><textarea name="bodyMd">My draft</textarea><button>Save</button><p data-outcome></p></form>
<form id="plain" action="/tasks/1/comment" method="post"><input name="body" value="Looks good"></form>
<form id="search" action="/search" method="get"><input name="q" value="budget"></form>
</body>`;

function rig() {
  const dom = new JSDOM(page);
  const document = dom.window.document;
  const reached: string[] = [];
  document.addEventListener('submit', (event) => {
    reached.push((event.target as Element).id);
  });
  wireDesktopGuard(dom.window as unknown as Window);
  const status = (detail: unknown): void => {
    dom.window.dispatchEvent(new dom.window.CustomEvent('uw-desktop-status', { detail }));
  };
  const submit = (id: string): boolean => {
    const form = document.getElementById(id);
    const event = new dom.window.Event('submit', { bubbles: true, cancelable: true });
    return form?.dispatchEvent(event) ?? false;
  };
  return { document, reached, status, submit };
}

const offline = { kind: 'offline_live', at: 7, count: 0, action: 'none' };
const waiting = { kind: 'waiting', at: 8, count: 1, action: 'none' };

describe('OF a live page in the desktop app holds a submit while the platform is unreachable', () => {
  it('lets a submit through before any status arrives', () => {
    const world = rig();
    expect(world.submit('with-outcome')).toBe(true);
    expect(world.reached).toEqual(['with-outcome']);
  });

  it('an offline submit is held with the text intact', () => {
    const world = rig();
    world.status(offline);
    expect(world.submit('with-outcome')).toBe(false);
    expect(world.reached).toEqual([]);
    const form = world.document.getElementById('with-outcome');
    expect(form?.querySelector('textarea')?.value).toBe('My draft');
    expect(form?.querySelector('[data-outcome]')?.textContent).toBe(HELD_OFFLINE_TEXT);
  });

  it('adds its own note to a form with no outcome region', () => {
    const world = rig();
    world.status(offline);
    expect(world.submit('plain')).toBe(false);
    const notes = world.document.querySelectorAll('#plain [data-desktop-held]');
    expect(notes).toHaveLength(1);
    expect(notes[0]?.textContent).toBe(HELD_OFFLINE_TEXT);
    expect(notes[0]?.getAttribute('role')).toBe('status');
    world.submit('plain');
    expect(world.document.querySelectorAll('#plain [data-desktop-held]')).toHaveLength(1);
  });

  it('clears the notes and lets submits through on the next status that is not offline', () => {
    const world = rig();
    world.status(offline);
    world.submit('with-outcome');
    world.submit('plain');
    world.status(waiting);
    const outcome = world.document.querySelector('#with-outcome [data-outcome]');
    expect(outcome?.textContent).toBe('');
    expect(world.document.querySelectorAll('[data-desktop-held]')).toHaveLength(0);
    expect(world.submit('with-outcome')).toBe(true);
    expect(world.reached).toEqual(['with-outcome']);
  });

  it('ignores a forged status, so it neither holds nor releases', () => {
    const world = rig();
    world.status({ ...offline, extra: true });
    world.status('offline_live');
    expect(world.submit('with-outcome')).toBe(true);
    world.status(offline);
    world.status({ kind: 'up_to_date' });
    expect(world.submit('plain')).toBe(false);
  });
});

describe('OF the desktop offline guard leaves reads alone', () => {
  it('lets a search or filter form through while offline, so the app can show the copy', () => {
    const world = rig();
    world.status(offline);
    expect(world.submit('search')).toBe(true);
    expect(world.reached).toEqual(['search']);
    expect(world.document.querySelectorAll('#search [data-desktop-held]')).toHaveLength(0);
  });
});
