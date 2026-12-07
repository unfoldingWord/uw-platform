import type { Child } from 'hono/jsx';
import type { LedgerLabel } from '@uw/contracts';
import type { Executor } from '@uw/db/client';
import { Badge, type BadgeTone } from '@uw/ui/components/badge.tsx';
import { Note } from '@uw/ui/components/note.tsx';
import { Section } from '@uw/ui/components/section.tsx';
import { Table } from '@uw/ui/components/table.tsx';
import type { PersonName } from '../../people/directory.ts';
import {
  ledgerView,
  type LedgerRecord,
  type LedgerView,
  type LedgerViewEntry,
} from '../../pages/ledger-view.ts';
import type { ScreenKernel } from './frame.tsx';
import { pageLink } from './page-shown.ts';
import { itemPath, pagePath } from './paths.ts';
import { namesOf, shownIdentity, Who, type Reading } from './person.tsx';

type Shown = { readonly type: string; readonly frontmatter: unknown };

const labelWords: Readonly<Record<LedgerLabel, string>> = {
  observed: 'Observed',
  confirmed: 'Confirmed',
  inferred: 'Inferred',
  assumed: 'Assumed',
  unknown: 'Unknown',
};

const labelTones: Readonly<Record<LedgerLabel, BadgeTone>> = {
  observed: 'info',
  confirmed: 'success',
  inferred: 'neutral',
  assumed: 'neutral',
  unknown: 'held',
};

const unreadable = 'A record you cannot read';

function RecordLink(props: { readonly record: LedgerRecord }) {
  const { record } = props;
  if (record.kind === 'requester') return <>Requester</>;
  if (record.kind === 'unreadable') return <>{unreadable}</>;
  const href = record.kind === 'item' ? itemPath(record.harnessId, record.id) : pagePath(record.id);
  return (
    <a href={href} class={pageLink}>
      {record.title}
    </a>
  );
}

function SubjectLine(props: { readonly label: string; readonly record: LedgerRecord | null }) {
  if (props.record === null) return null;
  return (
    <p class="m-0 text-sm text-text">
      {`${props.label}: `}
      <RecordLink record={props.record} />
    </p>
  );
}

function Subject(props: { readonly subject: LedgerView['subject'] }) {
  return (
    <Section title="What it is about" tight attrs={{ 'data-ledger-subject': '' }}>
      <SubjectLine label="Item" record={props.subject.item} />
      <SubjectLine label="Page" record={props.subject.page} />
    </Section>
  );
}

function unknownCount(entries: readonly LedgerViewEntry[]): number {
  return entries.filter((entry) => entry.label === 'unknown').length;
}

function settledWords(entries: readonly LedgerViewEntry[]): string {
  if (entries.length === 0) return 'Not settled: it has no entries yet.';
  const unknown = unknownCount(entries);
  if (unknown === 0) return 'Settled: no entry is unknown.';
  const counted = unknown === 1 ? '1 entry is unknown' : `${String(unknown)} entries are unknown`;
  return `Not settled: ${counted}. The item leaves discovery only once no entry is unknown.`;
}

function Settled(props: { readonly entries: readonly LedgerViewEntry[] }) {
  const { entries } = props;
  const settled = entries.length > 0 && unknownCount(entries) === 0;
  return (
    <div data-ledger-settled="">
      <Note tone={settled ? 'info' : 'held'}>{settledWords(entries)}</Note>
    </div>
  );
}

const columns = [
  { key: 'statement', label: 'Statement', wide: 'medium' },
  { key: 'label', label: 'Label' },
  { key: 'source', label: 'Source' },
  { key: 'confirmed', label: 'Confirmed by' },
  { key: 'asOf', label: 'As of', date: true },
] as const;

function rowOf(entry: LedgerViewEntry, names: ReadonlyMap<string, PersonName>, reading: Reading) {
  const confirmer =
    entry.confirmedBy === null
      ? 'None'
      : shownIdentity(entry.confirmedBy, names, () => 'Someone no longer listed');
  return {
    statement: entry.statement,
    label: (
      <span data-ledger-label={entry.label}>
        <Badge tone={labelTones[entry.label]}>{labelWords[entry.label]}</Badge>
      </span>
    ),
    source: <RecordLink record={entry.source} />,
    confirmed:
      typeof confirmer === 'string' ? confirmer : <Who reading={reading} who={confirmer} />,
    asOf: entry.asOf,
  };
}

function Entries(props: {
  readonly entries: readonly LedgerViewEntry[];
  readonly names: ReadonlyMap<string, PersonName>;
  readonly reading: Reading;
}) {
  const { entries } = props;
  const count = entries.length === 1 ? '1 entry' : `${String(entries.length)} entries`;
  return (
    <Section title="Entries" sub={count} attrs={{ 'data-ledger-entries': '' }}>
      <Settled entries={entries} />
      {entries.length === 0 ? null : (
        <Table
          caption="The entries of this evidence ledger"
          columns={columns}
          rows={entries.map((entry) => rowOf(entry, props.names, props.reading))}
        />
      )}
    </Section>
  );
}

export async function ledgerParts(db: Executor, screen: ScreenKernel, page: Shown): Promise<Child> {
  const reading = { reader: screen.caller.actor, at: screen.at };
  const view = await ledgerView(db, { actor: reading.reader, at: reading.at }, page);
  if (view === null) return null;
  const names = await namesOf(
    db,
    view.entries.map((entry) => entry.confirmedBy),
  );
  return (
    <>
      <Subject subject={view.subject} />
      <Entries entries={view.entries} names={names} reading={reading} />
    </>
  );
}
