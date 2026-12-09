import { describe, expect, it } from 'vitest';
import { tauriFolder } from './port.ts';

function answering(state: unknown) {
  return tauriFolder(async (command) => (command === 'folder_current' ? state : null));
}

describe('the folder bridge to the desktop shell', () => {
  it('names a saved folder it cannot open, but does not offer it for use', async () => {
    const folder = answering({ path: '/media/stick/notes', available: false });
    expect(await folder.current()).toBeNull();
    expect(await folder.saved()).toBe('/media/stick/notes');
  });

  it('offers an open folder for use', async () => {
    const folder = answering({ path: '/notes', available: true });
    expect(await folder.current()).toBe('/notes');
    expect(await folder.saved()).toBe('/notes');
  });

  it('names nothing when no folder is chosen', async () => {
    const folder = answering(null);
    expect(await folder.current()).toBeNull();
    expect(await folder.saved()).toBeNull();
  });
});
