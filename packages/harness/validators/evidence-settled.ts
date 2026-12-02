import { ledgerEntries, reconcileLedger, type LedgerDiscrepancy } from '../ledger/reconcile.ts';
import type { ValidationContext } from './context.ts';

const key = 'evidence_settled';
const missing = [`${key}: ledger_missing`];
const unreadable = [`${key}: ledger_unreadable`];
const empty = [`${key}: ledger_empty`];

function line(discrepancy: LedgerDiscrepancy): string {
  return `${key}: ${discrepancy.hold} ${discrepancy.entry}`;
}

export function evidenceSettled(context: ValidationContext): readonly string[] {
  const ledger = context.ledger;
  if (ledger === undefined || ledger.page === null) return missing;
  if (!ledger.readable(ledger.page)) return unreadable;
  const entries = ledgerEntries(ledger.page.frontmatter);
  if (entries === null) return missing;
  if (entries.length === 0) return empty;
  const unknown: readonly LedgerDiscrepancy[] = entries
    .filter((entry) => entry.label === 'unknown')
    .map((entry) => ({ entry: entry.id, hold: 'unknown_entry' }));
  return [...unknown, ...reconcileLedger(ledger.page.frontmatter, ledger)].map(line);
}
