import type { OutboxEntry } from '@uw/contracts';
import { ButtonLink } from '@uw/ui/components/button.tsx';
import { ListRow, RowList } from '@uw/ui/components/list-row.tsx';
import { Note } from '@uw/ui/components/note.tsx';
import { Section } from '@uw/ui/components/section.tsx';
import { RECONNECT_REVIEW_PATH } from '@uw/ui/components/sync-status.tsx';
import { FormActions, FormShape } from '@uw/ui/shapes/form.tsx';
import type { Shown } from '@uw/offline-ui/screens/context';
import { entryTitle } from '@uw/offline-ui/screens/entry-words';
import { DesktopForm } from './desktop-form.tsx';
import { SIGN_OUT_PATH } from './paths.ts';
import type { DesktopFacts, KeptCopy } from './settings.tsx';

const TITLE = 'Sign Out';
const SCOPE = 'desktop-sign-out';
const unsentStates: ReadonlySet<string> = new Set(['waiting', 'sending', 'held']);

function lost(count: number): string {
  return count === 1
    ? '1 change has not reached the platform and will be lost.'
    : `${count} changes have not reached the platform and will be lost.`;
}

function filesWords(count: number): string {
  return count === 1
    ? '1 file in your Markdown folder is erased too.'
    : `${count} files in your Markdown folder are erased too.`;
}

function stateWords(entry: OutboxEntry): string {
  return entry.state === 'held' ? 'Waits for your review' : 'Not sent yet';
}

function Unsent(props: { readonly entries: readonly OutboxEntry[] }) {
  if (props.entries.length === 0) return null;
  return (
    <Section title="Changes not sent">
      <Note tone="held">{lost(props.entries.length)}</Note>
      <RowList label="Changes not sent">
        {props.entries.map((entry) => (
          <ListRow title={entryTitle(entry)} meta={stateWords(entry)} />
        ))}
      </RowList>
      <FormActions>
        <ButtonLink href={RECONNECT_REVIEW_PATH} variant="primary" attrs={{ autofocus: true }}>
          Review them first
        </ButtonLink>
      </FormActions>
    </Section>
  );
}

export async function signOutScreen(copy: KeptCopy, facts: DesktopFacts): Promise<Shown> {
  const outbox = await copy.store.listOutbox();
  const unsent = outbox.filter((entry) => unsentStates.has(entry.state));
  const files = facts.files ?? 0;
  const body = (
    <FormShape head={{ title: TITLE, lede: "Signing out erases this computer's copy." }}>
      <Unsent entries={unsent} />
      {files > 0 ? <Note tone="held">{filesWords(files)}</Note> : null}
      <FormActions>
        <DesktopForm command="back" label="Keep working" scope={SCOPE} />
        <DesktopForm
          command="sign_out"
          label="Sign out and erase this computer's copy"
          scope={SCOPE}
          variant="human"
        />
      </FormActions>
    </FormShape>
  );
  return { title: TITLE, current: SIGN_OUT_PATH, crumbs: [{ label: TITLE }], body };
}
