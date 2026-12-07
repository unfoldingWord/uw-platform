import type { EventEvidence, HarnessEvent, ItemState, PullRequestDeclaration } from '@uw/contracts';
import type { ShipHarness } from '../gates/ship-input.ts';
import type { DiffStat } from '../github/diff-stat.ts';
import type { LedgerRecords } from '../ledger/reconcile.ts';
import type { PageFacts, PullRequestFacts, PullRequestRef } from '../ports.ts';

export type PullRequestContext = {
  readonly facts: PullRequestFacts | null;
  readonly change: { readonly pullRequest: PullRequestRef; readonly head: string } | null;
  readonly harness: ShipHarness;
};

export type FixContext = {
  readonly pull: DiffStat | null;
  readonly fix: DiffStat | null;
  readonly declared: PullRequestDeclaration | null;
  readonly declaration: PullRequestDeclaration | null;
  readonly claimed: boolean;
  readonly samePullRequest: boolean;
};

export type ValidationContext = {
  readonly item: ItemState;
  readonly events: readonly HarnessEvent[];
  readonly pages: ReadonlyMap<string, PageFacts>;
  readonly attaching: readonly Attachment[];
  readonly fix?: FixContext | null;
  readonly ledger?: LedgerContext;
  readonly pullRequest?: PullRequestContext | null;
  readonly byPerson?: boolean;
};
export type LedgerContext = LedgerRecords & { readonly page: PageFacts | null };
export type Attachment = EventEvidence['learning_attached'];
export type Validator = (context: ValidationContext) => readonly string[];
