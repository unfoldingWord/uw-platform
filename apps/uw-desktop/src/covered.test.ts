import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SETTINGS_PATH } from './screens/paths.ts';
import { syncedMeta } from './testing/replies.ts';
import { click, desktopWorld, type World } from './testing/world.ts';

const shellScripts = readFileSync(
  new URL('../src-tauri/src/copy_scripts.rs', import.meta.url),
  'utf8',
);

const scripts = new Map(
  [...shellScripts.matchAll(/pub const (\w+): &str =\s*"([^"]*)";/g)].map(([, name, body]) => [
    name,
    body,
  ]),
);

function shellScript(name: string): string {
  const found = scripts.get(name);
  if (found === undefined) throw new Error(`${name} is not in copy_scripts.rs`);
  return found;
}

function run(world: World, name: string): void {
  new Function('document', shellScript(name))(world.document);
}

function hidden(world: World): boolean {
  return world.document.body.closest('[inert][aria-hidden="true"]') !== null;
}

describe('the copy is hidden from assistive technology while the live page covers it', () => {
  it('stays hidden when the copy redraws its page in place', async () => {
    const world = await desktopWorld({ meta: syncedMeta });
    run(world, 'COVER_SCRIPT');
    expect(hidden(world)).toBe(true);
    await world.desktop.router.redraw();
    expect(hidden(world)).toBe(true);
  });

  it('stays hidden when the copy draws another path', async () => {
    const world = await desktopWorld({ meta: syncedMeta });
    run(world, 'COVER_SCRIPT');
    click(world, `nav[aria-label="Main"] a[href="${SETTINGS_PATH}"]`);
    await world.desktop.settled();
    expect(world.document.querySelector('h1')?.textContent?.trim()).toBe('Settings');
    expect(hidden(world)).toBe(true);
  });

  it('is heard again once the copy is shown', async () => {
    const world = await desktopWorld({ meta: syncedMeta });
    run(world, 'COVER_SCRIPT');
    await world.desktop.router.redraw();
    run(world, 'UNCOVER_SCRIPT');
    expect(hidden(world)).toBe(false);
    for (const element of [world.document.documentElement, world.document.body]) {
      expect(element.hasAttribute('inert')).toBe(false);
      expect(element.hasAttribute('aria-hidden')).toBe(false);
    }
  });
});
