import { describe, expect, it } from 'vitest';
import { assistantNameCheck } from './name-check.ts';
import type { Directory, DirectoryAnswer, DirectoryUser } from './directory.ts';

type Held = { readonly users: readonly DirectoryUser[]; readonly groups: readonly string[] };
type Down = { readonly users?: boolean; readonly groups?: boolean };

const domain = 'unfoldingword.org';
const harnessId = '00000000-0000-4000-8000-00000000d701';

function directoryOf(held: Held, down: Down = {}): Directory {
  const unavailable = { ok: false, failure: 'unavailable' } as const;
  return {
    user: async (key): Promise<DirectoryAnswer<DirectoryUser | null>> =>
      down.users === true
        ? unavailable
        : { ok: true, value: held.users.find((user) => user.address === key) ?? null },
    group: async (key) =>
      down.groups === true
        ? unavailable
        : { ok: true, value: held.groups.includes(key) ? { address: key } : null },
    insert: async () => unavailable,
    setSuspended: async () => unavailable,
    remove: async () => unavailable,
    suspendedUsers: async () => unavailable,
  };
}

const user = (address: string, owner: string | null = null): DirectoryUser => ({
  id: '1',
  address,
  suspended: false,
  harnessId: owner,
});

describe('PA-14 a name is free only when no user, alias or group in Workspace holds it', () => {
  it('refuses a name a group holds, up front, and one a person holds', async () => {
    const held = { users: [user(`silas@${domain}`)], groups: [`team@${domain}`] };
    const check = (name: string) =>
      assistantNameCheck({ directory: directoryOf(held), domain }, name, null);
    expect(await check('team')).toBe('taken');
    expect(await check('silas')).toBe('taken');
    expect(await check('barnabas')).toBe('free');
  });

  it('lets an assistant keep the user it already owns', async () => {
    const held = { users: [user(`barnabas@${domain}`, harnessId)], groups: [] };
    const side = { directory: directoryOf(held), domain };
    expect(await assistantNameCheck(side, 'barnabas', harnessId)).toBe('free');
    expect(await assistantNameCheck(side, 'barnabas', null)).toBe('taken');
  });
});

describe('PA-14 a name Google cannot check is refused (fail closed, ADR 0055)', () => {
  const empty = { users: [], groups: [] };

  it('answers unverifiable when the user lookup cannot answer', async () => {
    const side = { directory: directoryOf(empty, { users: true }), domain };
    expect(await assistantNameCheck(side, 'barnabas', null)).toBe('unverifiable');
  });

  it('answers unverifiable when the group lookup cannot answer', async () => {
    const side = { directory: directoryOf(empty, { groups: true }), domain };
    expect(await assistantNameCheck(side, 'barnabas', null)).toBe('unverifiable');
  });

  it('still answers taken when a user holds the name, whatever the groups say', async () => {
    const held = { users: [user(`silas@${domain}`)], groups: [] };
    const side = { directory: directoryOf(held, { groups: true }), domain };
    expect(await assistantNameCheck(side, 'silas', null)).toBe('taken');
  });
});
