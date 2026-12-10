import { describe, expect, it } from 'vitest';
import { jsx } from 'hono/jsx';
import { documentOf } from '@uw/offline-ui/testing/checks';
import { setOutcome } from '../form-state.ts';
import { FolderSection, systemOf, type FolderFacts } from './folder-section.tsx';

async function section(facts: FolderFacts): Promise<Document> {
  const html = await jsx(FolderSection, { facts }).toString();
  return documentOf(`<main>${html}</main>`);
}

const unchosen: FolderFacts = { path: null, notes: [] };

describe('the folder section of the settings screen', () => {
  it('shows a refusal right below the path field, not at the far end of the form', async () => {
    const document = await section(unchosen);
    const form = document.querySelector('form[data-command="choose_folder"]');
    if (form === null) throw new Error('no choose form');
    setOutcome(form, 'There is no folder at that path.');
    const field = form.querySelector('input[name="path"]')?.parentElement;
    expect(field?.nextElementSibling?.textContent).toBe('There is no folder at that path.');
    expect(field?.nextElementSibling?.getAttribute('role')).toBe('status');
  });

  it('offers the folder dialog of the computer before a typed path', async () => {
    const document = await section(unchosen);
    const forms = [...document.querySelectorAll('form[data-command]')];
    expect(forms.map((form) => form.getAttribute('data-command'))).toEqual([
      'pick_folder',
      'choose_folder',
    ]);
    expect(forms[0]?.getAttribute('data-endpoint')).toBe('/desktop');
    expect(forms[0]?.querySelector('button[type="submit"]')?.textContent).toBe('Choose a folder');
  });

  it('offers neither while a folder is in use', async () => {
    const document = await section({ path: '/home/ana/notes', notes: [] });
    expect(document.querySelector('form[data-command="pick_folder"]')).toBeNull();
    expect(document.querySelector('form[data-command="choose_folder"]')).toBeNull();
  });

  it.each([
    ['mac', '~/uw-pages or /Users/ana/uw-pages'],
    ['windows', '~\\uw-pages or C:\\Users\\ana\\uw-pages'],
    ['linux', '~/uw-pages or /home/ana/uw-pages'],
  ] as const)('gives a path example for %s', async (system, example) => {
    const document = await section({ ...unchosen, system });
    expect(document.body.textContent).toContain(example);
  });

  it('gives the Linux example when the system is not known', async () => {
    const document = await section(unchosen);
    expect(document.body.textContent).toContain('/home/ana/uw-pages');
  });
});

describe('the system a path example is written for', () => {
  it.each([
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', 'mac'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Edg/131.0', 'windows'],
    ['Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15', 'linux'],
    ['', 'linux'],
  ] as const)('reads %s as %s', (agent, system) => {
    expect(systemOf(agent)).toBe(system);
  });
});
