import { HOLD_MAX_DAYS, holdAreaSchema, type ReplicaHold } from '@uw/contracts';
import { formatLocalInstant, type LocalClock } from '@uw/core/dates';
import { Button, ButtonLink } from '@uw/ui/components/button.tsx';
import { PlatformCommandForm } from '@uw/ui/components/command-form.tsx';
import { EmptyState } from '@uw/ui/components/empty-state.tsx';
import { SelectField, TextAreaField } from '@uw/ui/components/field.tsx';
import { ListRow, RowList } from '@uw/ui/components/list-row.tsx';
import { Note } from '@uw/ui/components/note.tsx';
import { Section } from '@uw/ui/components/section.tsx';
import { FormActions, FormShape } from '@uw/ui/shapes/form.tsx';
import type { ScreenContext, Shown } from '@uw/offline-ui/screens/context';
import type { ReplicaMeta, ReplicaStore } from '@uw/sync-client/store';
import { DesktopForm } from './desktop-form.tsx';
import { FolderSection, type FolderFacts } from './folder-section.tsx';
import { HOLD_ENDPOINT, SETTINGS_PATH, SIGN_OUT_PATH } from './paths.ts';

export type DesktopFacts = {
  readonly origin: string;
  readonly folder: FolderFacts;
  readonly files?: number;
  readonly signInFailed?: boolean;
};
export type KeptCopy = { readonly store: ReplicaStore; readonly meta: ReplicaMeta };

const SCOPE = 'desktop-settings';
const areaNames: ReadonlyMap<string, string> = new Map([
  ['60-69', '60-69 Field Programs'],
  ['70-79', '70-79 Field Programs'],
]);

function areaName(area: string): string {
  return areaNames.get(area) ?? area;
}

function AccountWords(props: { readonly meta: ReplicaMeta }) {
  const { meta } = props;
  if (meta.signedOut) return <Note tone="held">Nobody is signed in on this copy.</Note>;
  if (meta.person === null) {
    return <Note>This copy has not synced yet, so it does not know who is signed in.</Note>;
  }
  return <Note>Signed in as {meta.person.name}.</Note>;
}

function AccountSection(props: { readonly meta: ReplicaMeta }) {
  const known = !props.meta.signedOut && props.meta.person !== null;
  return (
    <Section title="Account">
      <AccountWords meta={props.meta} />
      {known ? (
        <ButtonLink href={SIGN_OUT_PATH}>Sign out</ButtonLink>
      ) : (
        <DesktopForm command="sign_in" label="Sign in" scope={SCOPE} variant="primary" />
      )}
    </Section>
  );
}

function PlatformSection(props: { readonly origin: string }) {
  return (
    <Section title="Platform">
      <Note>This copy syncs with {props.origin}.</Note>
      <DesktopForm command="sync" label="Sync now" scope={SCOPE} />
      <DesktopForm command="back" label="Back" scope={SCOPE} />
    </Section>
  );
}

function Holds(props: { readonly holds: readonly ReplicaHold[]; readonly clock: LocalClock }) {
  if (props.holds.length === 0) {
    return <Note tone="held">This computer holds no sensitive area.</Note>;
  }
  return (
    <RowList label="Sensitive areas held">
      {props.holds.map((hold) => (
        <ListRow
          title={areaName(hold.area)}
          meta={`Held until ${formatLocalInstant(new Date(hold.until), props.clock)}`}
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

function HoldSection(props: { readonly meta: ReplicaMeta; readonly clock: LocalClock }) {
  const { meta } = props;
  return (
    <Section title="Sensitive areas">
      <Note>
        Sensitive areas are kept on a computer only when an admin of the area agrees, for at most{' '}
        {HOLD_MAX_DAYS} days. The admin decides on the access screen of the platform, and the area
        arrives with the next sync after they agree.
      </Note>
      <Holds holds={meta.holds} clock={props.clock} />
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

export function settingsScreen(
  copy: KeptCopy,
  facts: DesktopFacts,
  context: ScreenContext,
): Promise<Shown> {
  const body = (
    <FormShape head={{ title: 'Settings', lede: 'How this computer keeps your offline copy.' }}>
      <AccountSection meta={copy.meta} />
      <PlatformSection origin={facts.origin} />
      <FolderSection facts={facts.folder} />
      <HoldSection meta={copy.meta} clock={context.clock} />
    </FormShape>
  );
  return Promise.resolve({
    title: 'Settings',
    current: SETTINGS_PATH,
    crumbs: [{ label: 'Settings' }],
    body,
  });
}
