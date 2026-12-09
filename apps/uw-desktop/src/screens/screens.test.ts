import { describe, expect, it } from 'vitest';
import { memoryStore } from '@uw/sync-client/memory-store';
import { emptyMeta, type ReplicaMeta } from '@uw/sync-client/store';
import { entry, personId, replicaId } from '@uw/sync-client/testing/rows';
import { documentOf, offlineScreenProblems } from '@uw/offline-ui/testing/checks';
import { drawDesktop } from './draw.tsx';
import type { DesktopFacts } from './settings.tsx';
import { SETTINGS_PATH } from './paths.ts';

const now = new Date('2026-12-08T10:00:00.000Z');
const config = {
  appCssPath: '/assets/app-0123456789ab.css',
  islandsPath: '',
  wordmarkPath: '/assets/w.png',
  markPath: '/assets/m.png',
  offline: true,
};
const synced: ReplicaMeta = {
  ...emptyMeta,
  replicaId,
  cursor: 'c',
  person: { id: personId, name: 'Ana Ruiz' },
  held: ['10-19'],
  lastSyncedAt: '2026-12-08T09:00:00.000Z',
};
const facts: DesktopFacts = {
  signIn: 'signed_in',
  origin: 'https://uw.example',
  folder: { path: null, notes: [] },
};

async function drawn(path: string, meta: ReplicaMeta | null = synced, given = facts) {
  const store = memoryStore();
  if (meta !== null) await store.putMeta(meta);
  const html = await drawDesktop(new URL(`tauri://localhost${path}`), {
    store,
    now,
    config,
    facts: async () => given,
  });
  return { html, document: documentOf(html) };
}

function text(document: Document): string {
  return (document.body.textContent ?? '').replace(/\s+/g, ' ');
}

describe('the desktop screens are drawn in the shell, in light and dark, with names and focus', () => {
  it.each([[SETTINGS_PATH], ['/agents'], ['/'], ['/wiki']])('draws %s cleanly', async (path) => {
    const { html } = await drawn(path);
    expect(await offlineScreenProblems(html)).toEqual([]);
  });

  it('adds Settings to the navigation of every screen and marks it on the settings screen', async () => {
    const home = (await drawn('/')).document;
    expect(home.querySelector(`nav[aria-label="Main"] a[href="${SETTINGS_PATH}"]`)).not.toBeNull();
    const settings = (await drawn(SETTINGS_PATH)).document;
    const link = settings.querySelector(`nav[aria-label="Main"] a[href="${SETTINGS_PATH}"]`);
    expect(link?.getAttribute('aria-current')).toBe('page');
  });
});

describe('the settings screen', () => {
  it('shows the platform this copy syncs with, the sign-in and a way to sign out', async () => {
    const { document } = await drawn(SETTINGS_PATH);
    expect(text(document)).toContain(
      'This copy syncs with https://uw.example. For screens this app does not have, open the platform in your browser.',
    );
    expect(text(document)).toContain('You are signed in on this computer.');
    expect(document.querySelector('form[data-command="sign_out"]')).not.toBeNull();
    expect(document.querySelector('form[data-command="sign_in"]')).toBeNull();
  });

  it('offers a sign-in when no sign-in is kept', async () => {
    const { document } = await drawn(SETTINGS_PATH, synced, { ...facts, signIn: 'signed_out' });
    expect(text(document)).toContain('You are not signed in.');
    expect(document.querySelector('form[data-command="sign_in"]')).not.toBeNull();
  });

  it('says a development server needs no sign-in', async () => {
    const { document } = await drawn(SETTINGS_PATH, synced, { ...facts, signIn: 'dev' });
    expect(text(document)).toContain('development server');
    expect(document.querySelector('form[data-command="sign_in"]')).toBeNull();
  });

  it('warns that signing out erases changes not sent yet', async () => {
    const store = memoryStore();
    await store.putMeta(synced);
    await store.putOutbox(entry(1));
    const html = await drawDesktop(new URL(`tauri://localhost${SETTINGS_PATH}`), {
      store,
      now,
      config,
      facts: async () => facts,
    });
    expect(text(documentOf(html))).toContain('1 change waiting to be sent is erased too.');
  });
});

describe('the settings screen for the folder and sensitive areas', () => {
  it('offers to keep pages in a folder the person names, off until they do', async () => {
    const { document } = await drawn(SETTINGS_PATH);
    expect(text(document)).toContain('Markdown folder');
    expect(text(document)).toContain('Sensitive areas are never written there.');
    const form = document.querySelector('form[data-command="choose_folder"]');
    expect(form?.getAttribute('data-endpoint')).toBe('/desktop');
    expect(form?.querySelector('input[name="path"]')?.getAttribute('maxlength')).toBe('1000');
    expect(document.querySelector('form[data-command="forget_folder"]')).toBeNull();
  });

  it('names the folder in use, offers to stop, and lists what happened to files', async () => {
    const folder = { path: '/home/ana/notes', notes: ['10-19/a.md was deleted.'] };
    const { document } = await drawn(SETTINGS_PATH, synced, { ...facts, folder });
    expect(text(document)).toContain('Your pages are kept as markdown files in /home/ana/notes.');
    expect(text(document)).toContain('10-19/a.md was deleted.');
    expect(document.querySelector('form[data-command="forget_folder"]')).not.toBeNull();
    expect(document.querySelector('form[data-command="choose_folder"]')).toBeNull();
  });

  it('asks for a sensitive area with an area and a reason', async () => {
    const { document } = await drawn(SETTINGS_PATH);
    const form = document.querySelector('form[data-command="request_replica_hold"]');
    expect(form?.getAttribute('data-endpoint')).toBe('/api/sync/commands');
    const areas = [...(form?.querySelectorAll('select[name="area"] option') ?? [])];
    expect(areas.map((option) => option.getAttribute('value'))).toEqual(['60-69', '70-79']);
    expect(areas.map((option) => option.textContent?.trim())).toEqual([
      '60-69 Field Programs',
      '70-79 Field Programs',
    ]);
    expect(form?.querySelector('textarea[name="reason"]')?.getAttribute('maxlength')).toBe('280');
  });

  it('asks for one sync before a sensitive area can be asked for', async () => {
    const { document } = await drawn(SETTINGS_PATH, null);
    expect(document.querySelector('form[data-command="request_replica_hold"]')).toBeNull();
    expect(text(document)).toContain('Sync this copy once');
  });

  it('lists the sensitive areas this computer holds and until when', async () => {
    const holds = [{ area: '60-69' as const, until: '2027-01-31T23:59:59.000Z' }];
    const { document } = await drawn(SETTINGS_PATH, { ...synced, holds });
    expect(text(document)).toContain('60-69 Field Programs');
    expect(text(document)).toContain('Held until 2027-01-31 23:59 UTC');
  });
});

describe('a screen only the full platform has', () => {
  it('says so and offers to open the same path in the browser', async () => {
    const { document } = await drawn('/agents?tab=open');
    expect(text(document)).toContain('This screen needs the full platform.');
    const form = document.querySelector('form[data-command="open_in_browser"]');
    expect(form?.querySelector('input[name="path"]')?.getAttribute('value')).toBe(
      '/agents?tab=open',
    );
    expect(document.querySelector('a[href="/wiki"]')).not.toBeNull();
  });
});
