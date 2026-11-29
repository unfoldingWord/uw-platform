import { describe, expect, it } from 'vitest';
import { suspendedInWorkspace, type WorkspaceAccount } from './workspace-suspensions.ts';

const scope = { domain: 'unfoldingword.org', assistantUnit: '/Assistants' };
const ana = { personId: '00000000-0000-4000-8000-0000000f0001', email: 'ana@unfoldingword.org' };
const boaz = { personId: '00000000-0000-4000-8000-0000000f0002', email: 'boaz@unfoldingword.org' };
const silas = { personId: '00000000-0000-4000-8000-0000000f0003', email: 'silas@example.org' };

function account(address: string, overrides: Partial<WorkspaceAccount> = {}): WorkspaceAccount {
  return { address, suspended: true, orgUnitPath: '/Staff', ...overrides };
}

describe('PA-20 a person suspended in Google Workspace is chosen for deactivation', () => {
  it('chooses the active person whose primary address Google lists as suspended', () => {
    const chosen = suspendedInWorkspace(scope, [account('Ana@unfoldingword.org')], [ana, boaz]);
    expect(chosen).toEqual([ana]);
  });

  it('chooses nobody Google lists as not suspended, even when the list was asked for suspended users', () => {
    const chosen = suspendedInWorkspace(
      scope,
      [account('ana@unfoldingword.org', { suspended: false })],
      [ana],
    );
    expect(chosen).toEqual([]);
  });

  it('never chooses an assistant mailbox in the assistants unit or below it', () => {
    const accounts = [
      account('ana@unfoldingword.org', { orgUnitPath: '/Assistants' }),
      account('boaz@unfoldingword.org', { orgUnitPath: '/Assistants/Retired' }),
    ];
    expect(suspendedInWorkspace(scope, accounts, [ana, boaz])).toEqual([]);
  });

  it('keeps a unit whose name only starts like the assistants unit', () => {
    const accounts = [account('ana@unfoldingword.org', { orgUnitPath: '/AssistantsStaff' })];
    expect(suspendedInWorkspace(scope, accounts, [ana])).toEqual([ana]);
  });

  it('never chooses a person whose address is outside the Workspace domain', () => {
    const accounts = [account('silas@example.org'), account('ana@sub.unfoldingword.org')];
    expect(suspendedInWorkspace(scope, accounts, [ana, silas])).toEqual([]);
  });

  it('chooses each person once, in address order', () => {
    const accounts = [
      account('boaz@unfoldingword.org'),
      account('ana@unfoldingword.org'),
      account('boaz@unfoldingword.org'),
    ];
    expect(suspendedInWorkspace(scope, accounts, [boaz, ana])).toEqual([ana, boaz]);
  });
});
