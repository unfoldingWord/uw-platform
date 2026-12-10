import { describe, expect, it } from 'vitest';
import { platform, syncedMeta } from './testing/replies.ts';
import { callsOf, click, desktopWorld, hear, submit } from './testing/world.ts';

const back = 'main form[data-command="back"]';

function heading(document: Document): string {
  return document.querySelector('h1')?.textContent?.trim() ?? '';
}

describe('Back after Keep working on a sign-out screen opened inside the copy', () => {
  it('goes back to Reconnect Review, then to the live page', async () => {
    const world = await desktopWorld({ meta: syncedMeta, answer: platform() });
    await hear(world, { kind: 'draw', path: '/offline/reconnect' });
    click(world, 'a[href="/cdn-cgi/access/logout"]');
    await world.desktop.settled();
    expect(heading(world.document)).toBe('Sign Out');
    submit(world, back);
    await world.desktop.settled();
    expect(heading(world.document)).toBe('Reconnect Review');
    expect(callsOf(world, 'surface_back')).toEqual([]);
    submit(world, back);
    await world.desktop.settled();
    expect(callsOf(world, 'surface_back')).toEqual([[]]);
  });

  it('adds no Back step for a link to the screen already shown', async () => {
    const world = await desktopWorld({ meta: syncedMeta, answer: platform() });
    await hear(world, { kind: 'draw', path: '/offline/reconnect' });
    click(world, 'a[href="/offline/reconnect"]');
    await world.desktop.settled();
    submit(world, back);
    await world.desktop.settled();
    expect(callsOf(world, 'surface_back')).toEqual([[]]);
  });
});
