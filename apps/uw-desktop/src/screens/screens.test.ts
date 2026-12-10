import { describe, expect, it } from 'vitest';
import { memoryStore } from '@uw/sync-client/memory-store';
import { emptyMeta, type ReplicaMeta } from '@uw/sync-client/store';
import type { OutboxEntry } from '@uw/contracts';
import { entry, idOf, personId, replicaId } from '@uw/sync-client/testing/rows';
import { documentOf, offlineScreenProblems } from '@uw/offline-ui/testing/checks';
import { drawDesktop } from './draw.tsx';
import type { DesktopFacts } from './settings.tsx';
import { SETTINGS_PATH, SIGN_OUT_PATH } from './paths.ts';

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
  origin: 'https://uw.example',
  folder: { path: null, notes: [] },
};

async function drawn(
  path: string,
  meta: ReplicaMeta | null = synced,
  given = facts,
  outbox: readonly OutboxEntry[] = [],
) {
  const store = memoryStore();
  if (meta !== null) await store.putMeta(meta);
  for (const kept of outbox) await store.putOutbox(kept);
  const html = await drawDesktop(new URL(`tauri://localhost${path}`), {
    store,
    now,
    config,
    facts: async () => given,
    timeZone: 'UTC',
  });
  return { html, document: documentOf(html) };
}

function text(document: Document): string {
  return (document.body.textContent ?? '').replace(/\s+/g, ' ');
}

describe('the desktop screens are drawn in the shell, in light and dark, with names and focus', () => {
  it.each([
    [SETTINGS_PATH],
    ['/desktop/sign-out'],
    ['/desktop/signing-in'],
    ['/agents'],
    ['/'],
    ['/wiki'],
  ])('draws %s cleanly', async (path) => {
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
  it('says who is signed in, links to the sign-out screen and has no sign-in of its own', async () => {
    const { document } = await drawn(SETTINGS_PATH);
    expect(text(document)).toContain('Signed in as Ana Ruiz.');
    expect(document.querySelector('a[href="/desktop/sign-out"]')?.textContent?.trim()).toBe(
      'Sign out',
    );
    expect(document.querySelector('form[data-command="sign_in"]')).toBeNull();
    expect(document.querySelector('form[data-command="sign_out"]')).toBeNull();
  });

  it('names the platform, offers to sync now and to go back', async () => {
    const { document } = await drawn(SETTINGS_PATH);
    expect(text(document)).toContain('This copy syncs with https://uw.example.');
    expect(document.querySelector('form[data-command="sync"]')).not.toBeNull();
    expect(document.querySelector('form[data-command="back"]')).not.toBeNull();
    expect(document.querySelector('form[data-command="open_in_browser"]')).toBeNull();
  });

  it('offers a sign-in when this copy has nobody signed in', async () => {
    const { document } = await drawn(SETTINGS_PATH, { ...synced, signedOut: true });
    expect(text(document)).toContain('Nobody is signed in on this copy.');
    expect(document.querySelector('form[data-command="sign_in"]')).not.toBeNull();
  });

  it('says a copy that never synced does not know who is signed in yet', async () => {
    const { document } = await drawn(SETTINGS_PATH, null);
    expect(text(document)).toContain('This copy has not synced yet');
    expect(document.querySelector('form[data-command="sign_in"]')).not.toBeNull();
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
    expect(text(document)).toContain('Held until 2027-01-31 11:59 PM');
  });
});

describe('the sign-out screen', () => {
  it('names the page of an unsent edit as Reconnect Review does', async () => {
    const edit = entry(1, {
      command: 'update_page',
      body: { command: 'update_page', requestId: idOf(0x1001), title: 'Trip report' },
      state: 'held',
      held: { reason: 'conflict' },
    });
    const { document } = await drawn(SIGN_OUT_PATH, synced, facts, [edit]);
    const row = document.querySelector('[aria-label="Changes not sent"] li');
    expect((row?.textContent ?? '').replace(/\s+/g, ' ')).toContain('Edit to Trip report');
    expect(text(document)).not.toContain('Update page');
  });
});

describe('a screen the copy does not keep', () => {
  it('says it needs a connection and links to what the copy keeps', async () => {
    const { document } = await drawn('/agents?tab=open');
    expect(text(document)).toContain('This screen needs a connection.');
    expect(document.querySelector('form[data-command="open_in_browser"]')).toBeNull();
    expect(document.querySelector('a[href="/wiki"]')).not.toBeNull();
  });
});
