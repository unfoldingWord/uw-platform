import { describe, expect, it } from 'vitest';
import { page } from '@uw/sync-client/testing/rows';
import { SETTINGS_PATH } from './screens/paths.ts';
import { click, desktopWorld, submit } from './testing/world.ts';
import { syncedMeta } from './testing/replies.ts';

function heading(document: Document): string {
  return document.querySelector('h1')?.textContent?.trim() ?? '';
}

describe('the desktop window shows the local screens for every path', () => {
  it('opens on the home screen of the copy, whatever file the shell loaded', async () => {
    const world = await desktopWorld({ meta: syncedMeta, path: '/index.html' });
    expect(heading(world.document)).toBe('On This Device');
    expect(world.document.title).toContain('On This Device');
  });

  it('follows a link in the page without leaving it, and goes back on history', async () => {
    const world = await desktopWorld({
      meta: syncedMeta,
      seed: async (store) => store.putRows('pages', [page(1)]),
    });
    click(world, 'nav[aria-label="Main"] a[href="/wiki"]');
    await world.desktop.settled();
    expect(heading(world.document)).toBe('Pages');
    expect(world.window.location.pathname).toBe('/wiki');
    world.window.history.back();
    await new Promise((resolve) => world.window.addEventListener('popstate', resolve));
    await world.desktop.settled();
    expect(heading(world.document)).toBe('On This Device');
  });

  it('draws the settings screen from the navigation', async () => {
    const world = await desktopWorld({ meta: syncedMeta });
    click(world, `nav[aria-label="Main"] a[href="${SETTINGS_PATH}"]`);
    await world.desktop.settled();
    expect(heading(world.document)).toBe('Settings');
  });

  it('turns the log out link into the settings screen, where signing out is explained', async () => {
    const world = await desktopWorld({ meta: syncedMeta });
    click(world, 'a[href="/cdn-cgi/access/logout"]');
    await world.desktop.settled();
    expect(heading(world.document)).toBe('Settings');
  });
});

describe('the desktop window and the rest of the platform', () => {
  it('says a screen only the full platform has needs it, and opens that path in the browser', async () => {
    const world = await desktopWorld({ meta: syncedMeta, path: '/agents?tab=open' });
    expect(heading(world.document)).toBe('Needs The Full Platform');
    submit(world, 'form[data-command="open_in_browser"]');
    await world.desktop.settled();
    expect(world.bridge.opened).toEqual(['/agents?tab=open']);
    expect(
      world.document.querySelector('form[data-command="open_in_browser"] [data-outcome]')
        ?.textContent,
    ).toBe('Opened in your browser.');
  });

  it('keeps the theme the person chose and switches it from the account menu', async () => {
    const world = await desktopWorld({ meta: syncedMeta, theme: 'dark' });
    expect(world.document.documentElement.dataset.theme).toBe('dark');
    const light = world.document.querySelector<HTMLInputElement>(
      '#uw-theme-switch input[value="light"]',
    );
    expect(
      world.document.querySelector<HTMLInputElement>('#uw-theme-switch input[value="dark"]')
        ?.checked,
    ).toBe(true);
    light?.click();
    expect(world.document.documentElement.dataset.theme).toBe('light');
    expect(world.window.localStorage.getItem('uw-theme')).toBe('light');
  });
});
