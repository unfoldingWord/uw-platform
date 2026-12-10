import { diffWords } from 'diff';
import type { OutboxEntry } from '@uw/contracts';
import { formatLocalInstant } from '@uw/core/dates';
import { Button } from '@uw/ui/components/button.tsx';
import { OfflineCommandForm } from '@uw/ui/components/command-form.tsx';
import { TextAreaField, TextField } from '@uw/ui/components/field.tsx';
import { ListRow, RowList } from '@uw/ui/components/list-row.tsx';
import { Note } from '@uw/ui/components/note.tsx';
import { Section } from '@uw/ui/components/section.tsx';
import { reasonText } from '@uw/ui/components/text.ts';
import { WordPieces, type WordPiece } from '@uw/ui/components/word-changes.tsx';
import { ListShape } from '@uw/ui/shapes/list.tsx';
import type { ScreenContext, Shown } from './context.ts';
import { entryText, entryTitle } from './entry-words.ts';
import { offlinePaths } from './paths.ts';

type PageTheirs = { readonly version: number; readonly title: string; readonly bodyMd: string };

function pageTheirs(entry: OutboxEntry): PageTheirs | null {
  const theirs = entry.held?.theirs;
  return entry.base.kind === 'page_edit' && theirs !== undefined && 'version' in theirs
    ? theirs
    : null;
}

function piecesOf(theirs: string, mine: string): WordPiece[] {
  return diffWords(theirs, mine).map((change) => ({
    kind: change.added ? 'added' : change.removed ? 'removed' : 'same',
    text: change.value,
  }));
}

function EntryAction(props: {
  readonly entry: OutboxEntry;
  readonly action: 'discard_entry' | 'retry_entry';
  readonly label: string;
}) {
  return (
    <OfflineCommandForm
      command={props.action}
      endpoint={props.entry.endpoint}
      scope={props.entry.id}
      go={offlinePaths.reconnect}
    >
      <input type="hidden" name="entryId" value={props.entry.id} />
      <div>
        <Button type="submit">{props.label}</Button>
      </div>
    </OfflineCommandForm>
  );
}

function PageConflict(props: { readonly entry: OutboxEntry; readonly theirs: PageTheirs }) {
  const { entry, theirs } = props;
  const mine = entryText(entry, 'bodyMd');
  return (
    <>
      <Note tone="held">
        Someone saved this page while you were offline. Their text is struck through and yours is
        marked as added.
      </Note>
      <WordPieces pieces={piecesOf(theirs.bodyMd, mine)} />
      <OfflineCommandForm
        command="save_version"
        endpoint={entry.endpoint}
        scope={entry.id}
        go={offlinePaths.reconnect}
      >
        <input type="hidden" name="entryId" value={entry.id} />
        <TextField
          name="title"
          label="Title"
          scope={entry.id}
          value={entryText(entry, 'title') || theirs.title}
          maxLength={200}
        />
        <TextAreaField
          name="bodyMd"
          label="The version to save"
          scope={entry.id}
          value={entry.held?.proposal ?? mine}
          maxLength={1_000_000}
          rows={14}
        />
        <div>
          <Button type="submit" variant="primary">
            Save this version
          </Button>
        </div>
      </OfflineCommandForm>
      <EntryAction entry={entry} action="discard_entry" label="Discard my change" />
    </>
  );
}

function HeldEntry(props: { readonly entry: OutboxEntry }) {
  const { entry } = props;
  const theirs = pageTheirs(entry);
  return (
    <Section title={entryTitle(entry)} sub={reasonText(entry.held?.reason ?? 'held')} tight>
      {theirs === null ? (
        <>
          <EntryAction entry={entry} action="retry_entry" label="Try again" />
          <EntryAction entry={entry} action="discard_entry" label="Discard" />
        </>
      ) : (
        <PageConflict entry={entry} theirs={theirs} />
      )}
    </Section>
  );
}

function EntryRows(props: {
  readonly label: string;
  readonly entries: readonly OutboxEntry[];
  readonly meta: (entry: OutboxEntry) => string;
}) {
  if (props.entries.length === 0) return <Note tone="held">Nothing here.</Note>;
  return (
    <RowList label={props.label}>
      {props.entries.map((entry) => (
        <ListRow title={entryTitle(entry)} meta={props.meta(entry)} />
      ))}
    </RowList>
  );
}

function inState(outbox: readonly OutboxEntry[], states: readonly string[]): OutboxEntry[] {
  return outbox.filter((entry) => states.includes(entry.state));
}

export async function reconnectScreen(context: ScreenContext): Promise<Shown> {
  const outbox = await context.store.listOutbox();
  const held = inState(outbox, ['held']);
  const recorded = (entry: OutboxEntry) =>
    `Recorded ${formatLocalInstant(new Date(entry.recordedAt), context.clock)}`;
  const body = (
    <ListShape
      head={{
        title: 'Reconnect Review',
        lede: 'What was sent for you, and what waits for you.',
        actions: context.back,
      }}
    >
      <Section title="Waiting on you">
        {held.length === 0 ? <Note tone="held">Nothing waits on you.</Note> : null}
        {held.map((entry) => (
          <HeldEntry entry={entry} />
        ))}
      </Section>
      <Section title="Waiting to send">
        <EntryRows
          label="Waiting to send"
          entries={inState(outbox, ['waiting', 'sending'])}
          meta={recorded}
        />
      </Section>
      <Section title="Sent recently">
        <EntryRows
          label="Sent recently"
          entries={inState(outbox, ['sent']).reverse()}
          meta={() => 'Sent'}
        />
      </Section>
    </ListShape>
  );
  const crumbs = [{ label: 'Reconnect Review' }];
  return { title: 'Reconnect Review', current: offlinePaths.reconnect, crumbs, body };
}
