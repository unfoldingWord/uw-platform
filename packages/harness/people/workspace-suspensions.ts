export type WorkspaceAccount = {
  readonly address: string;
  readonly suspended: boolean;
  readonly orgUnitPath: string;
};

export type ActivePerson = { readonly personId: string; readonly email: string };

export type SuspensionScope = { readonly domain: string; readonly assistantUnit: string };

function inUnit(path: string, unit: string): boolean {
  return path === unit || path.startsWith(`${unit}/`);
}

function suspendedAddresses(
  scope: SuspensionScope,
  accounts: readonly WorkspaceAccount[],
): ReadonlySet<string> {
  const suffix = `@${scope.domain.toLowerCase()}`;
  return new Set(
    accounts
      .filter((one) => one.suspended && !inUnit(one.orgUnitPath, scope.assistantUnit))
      .map((one) => one.address.trim().toLowerCase())
      .filter((address) => address.endsWith(suffix)),
  );
}

export function suspendedInWorkspace(
  scope: SuspensionScope,
  accounts: readonly WorkspaceAccount[],
  active: readonly ActivePerson[],
): readonly ActivePerson[] {
  const suspended = suspendedAddresses(scope, accounts);
  return active
    .filter((person) => suspended.has(person.email.trim().toLowerCase()))
    .sort((a, b) => a.email.localeCompare(b.email));
}
