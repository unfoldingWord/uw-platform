import type { PgTable } from 'drizzle-orm/pg-core';
import {
  declarationOf,
  tableEntries,
  type Classification,
  type OfflineEligibility,
} from './declarations.ts';

export type OfflineTable = {
  readonly table: string;
  readonly classification: Classification;
  readonly offlineEligibility: OfflineEligibility;
};

export type PageTypeDeclaration = {
  readonly classification: Classification;
  readonly offlineEligibility: OfflineEligibility;
};

export type SyncManifest = {
  readonly tables: readonly { readonly table: string; readonly eligibility: OfflineEligibility }[];
  readonly pageTypes: readonly {
    readonly type: string;
    readonly eligibility: OfflineEligibility;
  }[];
};

const staysOnServer: ReadonlySet<Classification> = new Set(['restricted', 'sensitive']);

const mayLeave = (declaration: PageTypeDeclaration): boolean =>
  declaration.offlineEligibility !== 'never' && !staysOnServer.has(declaration.classification);

export function offlineTables(schema: Record<string, unknown>): OfflineTable[] {
  const exported = new Map(Object.entries(schema));
  return tableEntries(schema).flatMap(({ exportName, table }) => {
    const declaration = declarationOf(exported.get(exportName) as PgTable);
    return declaration ? [{ table, ...declaration }] : [];
  });
}

export function syncManifest(
  schema: Record<string, unknown>,
  pageTypes: Readonly<Record<string, PageTypeDeclaration>>,
): SyncManifest {
  return {
    tables: offlineTables(schema)
      .filter(mayLeave)
      .map(({ table, offlineEligibility }) => ({ table, eligibility: offlineEligibility })),
    pageTypes: Object.entries(pageTypes)
      .filter(([, declaration]) => mayLeave(declaration))
      .map(([type, declaration]) => ({ type, eligibility: declaration.offlineEligibility })),
  };
}
