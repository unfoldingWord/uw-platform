import { HOLD_MAX_DAYS, holdAreaSchema, type ReplicaHold } from '@uw/contracts';
import { formatInstant } from '@uw/core/dates';
import { Button } from '@uw/ui/components/button.tsx';
import { PlatformCommandForm } from '@uw/ui/components/command-form.tsx';
import { EmptyState } from '@uw/ui/components/empty-state.tsx';
import { SelectField, TextAreaField } from '@uw/ui/components/field.tsx';
import { ListRow, RowList } from '@uw/ui/components/list-row.tsx';
import { Note } from '@uw/ui/components/note.tsx';
import { Section } from '@uw/ui/components/section.tsx';
import { FormActions, FormShape } from '@uw/ui/shapes/form.tsx';
import type { Shown } from '@uw/offline-ui/screens/context';
import type { ReplicaMeta, ReplicaStore } from '@uw/sync-client/store';
import type { SignInState } from '../bridge.ts';
import { FolderSection, type FolderFacts } from './folder-section.tsx';
import { DESKTOP_ENDPOINT, HOLD_ENDPOINT, SETTINGS_PATH } from './paths.ts';

export type DesktopFacts = {
  readonly signIn: SignInState;
  readonly origin: string;
  readonly folder: FolderFacts;
};
export type KeptCopy = { readonly store: ReplicaStore; readonly meta: ReplicaMeta };

const SCOPE = 'desktop-settings';
const unsent: ReadonlySet<string> = new Set(['waiting', 'sending', 'held']);
const areaNames: ReadonlyMap<string, string> = new Map([
  ['60-69', '60-69 Field Programs'],
  ['70-79', '70-79 Field Programs'],
]);

function areaName(area: string): string {
  return areaNames.get(area) ?? area;
}

const signInWords: { readonly [S in SignInState]: string } = {
  signed_in: 'You are signed in on this computer.',
  signed_out: 'You are not signed in. Sign in to sync this copy.',
  dev: 'This copy syncs with a development server on this computer, so no sign-in is needed.',
};

function waitingWords(waiting: number): string {
  if (waiting === 0) return 'Signing out erases this copy from this computer.';
  const changes =
    waiting === 1 ? '1 change waiting to be sent is' : `${waiting} changes waiting to be sent are`;
  return `Signing out erases this copy from this computer. ${changes} erased too.`;
}

function DesktopForm(props: { readonly command: string; readonly label: string }) {
  return (
    <PlatformCommandForm endpoint={DESKTOP_ENDPOINT} command={props.command} scope={SCOPE}>
      <Button type="submit">{props.label}</Button>
    </PlatformCommandForm>
  );
}

function SignInSection(props: {
  readonly state: SignInState;
  readonly waiting: number;
  readonly signedOut: boolean;
}) {
  const offered = props.state === 'signed_out' || props.signedOut;
  return (
    <Section title="Sign-in">
      <Note>{signInWords[props.state]}</Note>
      {offered ? <DesktopForm command="sign_in" label="Sign in" /> : null}
      <Note tone="held">{waitingWords(props.waiting)}</Note>
      <DesktopForm command="sign_out" label="Sign out" />
    </Section>
  );
}

function PlatformSection(props: { readonly origin: string }) {
  return (
    <Section title="Platform">
      <Note>
        This copy syncs with {props.origin}. For screens this app does not have, open the platform
        in your browser.
      </Note>
      <PlatformCommandForm endpoint={DESKTOP_ENDPOINT} command="open_in_browser" scope={SCOPE}>
        <input type="hidden" name="path" value="/" />
        <Button type="submit" icon="arrow-up-right-from-square">
          Open in your browser
        </Button>
      </PlatformCommandForm>
    </Section>
  );
}

function Holds(props: { readonly holds: readonly ReplicaHold[] }) {
  if (props.holds.length === 0) {
    return <Note tone="held">This computer holds no sensitive area.</Note>;
  }
  return (
    <RowList label="Sensitive areas held">
      {props.holds.map((hold) => (
        <ListRow
          title={areaName(hold.area)}
          meta={`Held until ${formatInstant(new Date(hold.until))}`}
        />
      ))}
    </RowList>
  );
}

function HoldRequest() {
  const areas = holdAreaSchema.options.map((area) => ({ value: area, label: areaName(area) }));
  return (
    <PlatformCommandForm
      endpoint={HOLD_ENDPOINT}
      command="request_replica_hold"
      scope={SCOPE}
      stacked
    >
      <SelectField name="area" label="Area" scope={SCOPE} choices={areas} />
      <TextAreaField
        name="reason"
        label="Why this computer needs it"
        scope={SCOPE}
        maxLength={280}
      />
      <FormActions>
        <Button type="submit" variant="primary">
          Ask for this area
        </Button>
      </FormActions>
    </PlatformCommandForm>
  );
}

function HoldSection(props: { readonly meta: ReplicaMeta }) {
  const { meta } = props;
  return (
    <Section title="Sensitive areas">
      <Note>
        Sensitive areas are kept on a computer only when an admin of the area agrees, for at most{' '}
        {HOLD_MAX_DAYS} days. The admin decides on the access screen of the platform, and the area
        arrives with the next sync after they agree.
      </Note>
      <Holds holds={meta.holds} />
      {meta.replicaId === null ? (
        <EmptyState
          title="Sync this copy once"
          text="Then you can ask for a sensitive area here."
        />
      ) : (
        <HoldRequest />
      )}
    </Section>
  );
}

export async function settingsScreen(copy: KeptCopy, facts: DesktopFacts): Promise<Shown> {
  const outbox = await copy.store.listOutbox();
  const waiting = outbox.filter((entry) => unsent.has(entry.state)).length;
  const body = (
    <FormShape head={{ title: 'Settings', lede: 'How this computer keeps your offline copy.' }}>
      <SignInSection state={facts.signIn} waiting={waiting} signedOut={copy.meta.signedOut} />
      <PlatformSection origin={facts.origin} />
      <FolderSection facts={facts.folder} />
      <HoldSection meta={copy.meta} />
    </FormShape>
  );
  return { title: 'Settings', current: SETTINGS_PATH, crumbs: [{ label: 'Settings' }], body };
}
