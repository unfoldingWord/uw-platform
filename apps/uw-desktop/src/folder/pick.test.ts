import { describe, expect, it } from 'vitest';
import { emptyMeta } from '@uw/sync-client/store';
import { idOf } from '@uw/sync-client/testing/rows';
import { DESKTOP_ENDPOINT } from '../screens/paths.ts';
import { memoryDesktop } from '../testing/memory-ledger.ts';
import { fakeFolder, type FakeFolder } from '../testing/fake-folder.ts';
import { createFolder } from './controller.ts';
import { tauriFolder } from './port.ts';
import { unserialized } from './serial.ts';

const PICK = `${DESKTOP_ENDPOINT}/pick_folder`;

async function picking(folder: FakeFolder) {
  const store = memoryDesktop();
  await store.putMeta({ ...emptyMeta, held: ['10-19'] });
  let ids = 0;
  const ctl = createFolder({
    folder,
    store,
    notes: [],
    serial: unserialized,
    hold: (work) => work(),
    uuid: () => idOf(++ids),
    now: () => new Date('2026-12-08T10:00:00.000Z'),
  });
  const action = ctl.actions().get(PICK);
  if (action === undefined) throw new Error('no pick action');
  return action(new Map());
}

describe('choosing the folder through the dialog of the computer', () => {
  it('uses the folder the person picked and redraws', async () => {
    const folder = fakeFolder();
    folder.pickable = '/home/ana/uw-pages';
    expect(await picking(folder)).toEqual({
      text: 'Your pages are kept as markdown files in /home/ana/uw-pages.',
      redraw: true,
    });
    expect(folder.chosen).toBe('/home/ana/uw-pages');
  });

  it('says nothing was chosen when the dialog is closed', async () => {
    const folder = fakeFolder();
    expect(await picking(folder)).toEqual({ text: 'No folder was chosen.' });
    expect(folder.chosen).toBeNull();
  });

  it('names the refusal of a folder that is not empty', async () => {
    const folder = fakeFolder();
    folder.pickable = '/home/ana/taxes';
    folder.refusal = 'not_empty';
    const outcome = await picking(folder);
    expect(outcome.text).toContain('Choose an empty folder.');
    expect(folder.chosen).toBeNull();
  });

  it.each([
    ['in_use', 'Stop using the current folder first.'],
    [
      'not_sync_host',
      'This window cannot choose the folder. Open Settings in the app and try again.',
    ],
    ['not_allowed', 'The app cannot use a folder with that name. Choose another folder.'],
  ])('names the %s refusal in its own words', async (reason, words) => {
    const folder = fakeFolder();
    folder.pickable = '/home/ana/uw-pages';
    folder.refusal = reason;
    expect(await picking(folder)).toEqual({ text: words });
    expect(folder.chosen).toBeNull();
  });

  it('asks to stop using the current folder first', async () => {
    const folder = fakeFolder('/home/ana/notes');
    folder.pickable = '/home/ana/other';
    expect(await picking(folder)).toEqual({ text: 'Stop using the current folder first.' });
    expect(folder.chosen).toBe('/home/ana/notes');
  });
});

describe('the folder dialog through the desktop shell', () => {
  it('asks the shell for the folder_pick command and reads the chosen path', async () => {
    const asked: string[] = [];
    const folder = tauriFolder(async (command) => {
      asked.push(command);
      return '/home/ana/uw-pages';
    });
    expect(await folder.pick()).toBe('/home/ana/uw-pages');
    expect(asked).toEqual(['folder_pick']);
  });
});
