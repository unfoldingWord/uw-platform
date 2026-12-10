import { HOLD_MAX_DAYS } from '@uw/contracts';
import { formatDate } from '@uw/core/dates';
import { buttonClass } from '@uw/ui/components/button.tsx';
import { PlatformCommandForm } from '@uw/ui/components/command-form.tsx';
import { EmptyState } from '@uw/ui/components/empty-state.tsx';
import { fieldControl, fieldLabel } from '@uw/ui/components/field.tsx';
import { HumanActionButton } from '@uw/ui/components/human-action.tsx';
import { Section } from '@uw/ui/components/section.tsx';
import { Table } from '@uw/ui/components/table.tsx';
import { domId } from '@uw/ui/components/text.ts';
import type { HoldLine, HoldReview } from '../../sync/hold-reads.ts';
import { scopeLabel, type AccessView } from './access-view.ts';
import { Person } from './person.tsx';

type Names = Pick<AccessView, 'names' | 'reading'>;

const SYNC_ENDPOINT = '/api/sync/commands';

const DAY_MS = 24 * 60 * 60 * 1000;

const askedColumns = [
  { key: 'person', label: 'Person' },
  { key: 'device', label: 'Device' },
  { key: 'area', label: 'Area' },
  { key: 'reason', label: 'Reason' },
  { key: 'asked', label: 'Asked', date: true },
  { key: 'decide', label: 'Decide' },
];

const heldColumns = [
  { key: 'person', label: 'Person' },
  { key: 'device', label: 'Device' },
  { key: 'area', label: 'Area' },
  { key: 'ends', label: 'Ends', date: true },
  { key: 'revoke', label: 'Revoke' },
];

function HolderCell(props: { readonly names: Names; readonly line: HoldLine }) {
  const { names, line } = props;
  const name = names.names.get(line.personId);
  return (
    <span class="flex min-w-0 flex-col items-start gap-1">
      {name === undefined ? null : <Person reading={names.reading} person={name} />}
      <span class="text-sm text-text-3">{line.email}</span>
    </span>
  );
}

function holdWhat(line: HoldLine): string {
  return `${scopeLabel(line.area)} on ${line.device}`;
}

function EndsOn(props: { readonly line: HoldLine; readonly at: Date }) {
  const id = domId('field', 'expiresOn', props.line.holdId);
  const last = new Date(props.at.getTime() + (HOLD_MAX_DAYS - 1) * DAY_MS);
  return (
    <div class="flex min-w-0 flex-col gap-1">
      <label for={id} class={fieldLabel}>
        Ends
      </label>
      <input
        id={id}
        type="date"
        name="expiresOn"
        required
        min={formatDate(props.at)}
        max={formatDate(last)}
        class={fieldControl}
      />
    </div>
  );
}

function GrantHoldForm(props: { readonly line: HoldLine; readonly at: Date }) {
  const { line } = props;
  return (
    <PlatformCommandForm
      endpoint={SYNC_ENDPOINT}
      command="grant_replica_hold"
      scope={line.holdId}
      done={`Granted ${holdWhat(line)} until the end date.`}
    >
      <input type="hidden" name="holdId" value={line.holdId} />
      <EndsOn line={line} at={props.at} />
      <HumanActionButton
        itemId={line.holdId}
        label={`Grant ${holdWhat(line)}`}
        name="decision"
        value="grant_replica_hold"
      />
    </PlatformCommandForm>
  );
}

function DeclineHoldForm(props: { readonly line: HoldLine }) {
  const { line } = props;
  return (
    <PlatformCommandForm
      endpoint={SYNC_ENDPOINT}
      command="decline_replica_hold"
      scope={line.holdId}
      done={`Declined ${holdWhat(line)}.`}
    >
      <input type="hidden" name="holdId" value={line.holdId} />
      <HumanActionButton
        itemId={line.holdId}
        label={`Decline ${holdWhat(line)}`}
        name="decision"
        value="decline_replica_hold"
      />
    </PlatformCommandForm>
  );
}

function decideCell(line: HoldLine, at: Date) {
  if (line.own && line.manageable) return 'Another admin of this area decides';
  if (!line.manageable) return 'Waiting for an admin of this area';
  return (
    <div class="flex flex-wrap items-end gap-2">
      <GrantHoldForm line={line} at={at} />
      <DeclineHoldForm line={line} />
    </div>
  );
}

function RevokeHoldControl(props: { readonly line: HoldLine }) {
  const { line } = props;
  return (
    <details>
      <summary
        class={`${buttonClass('secondary', 'sm')} list-none`}
        aria-label={`Revoke ${holdWhat(line)} for ${line.email}`}
      >
        Revoke
      </summary>
      <div class="mt-2 flex flex-col gap-2">
        <p class="m-0 text-sm text-text">
          The device erases {scopeLabel(line.area)} the next time it syncs.
        </p>
        <PlatformCommandForm
          endpoint={SYNC_ENDPOINT}
          command="revoke_replica_hold"
          scope={line.holdId}
          done={`Revoked ${holdWhat(line)}.`}
        >
          <input type="hidden" name="holdId" value={line.holdId} />
          <HumanActionButton
            itemId={line.holdId}
            label="Confirm revoke"
            name="decision"
            value="revoke_replica_hold"
          />
        </PlatformCommandForm>
      </div>
    </details>
  );
}

function Asked(props: {
  readonly names: Names;
  readonly lines: readonly HoldLine[];
  readonly at: Date;
}) {
  const { lines, at } = props;
  return (
    <Section
      title="Devices asking to hold a sensitive area"
      sub="A desktop app asks to keep a field area offline. Grant it with an end date at most 90 days away."
      flush
    >
      {lines.length === 0 ? (
        <EmptyState title="Nobody is asking" />
      ) : (
        <Table
          caption="Devices asking to hold a sensitive area"
          columns={askedColumns}
          rows={lines.map((line) => ({
            person: <HolderCell names={props.names} line={line} />,
            device: line.device,
            area: scopeLabel(line.area),
            reason: line.reason,
            asked: formatDate(line.requestedAt),
            decide: decideCell(line, at),
          }))}
          bare
        />
      )}
    </Section>
  );
}

function Held(props: { readonly names: Names; readonly lines: readonly HoldLine[] }) {
  const { lines } = props;
  return (
    <Section
      title="Devices holding a sensitive area"
      sub="Each one erases the area on its end date, even offline"
      flush
    >
      {lines.length === 0 ? (
        <EmptyState title="No device holds a sensitive area" />
      ) : (
        <Table
          caption="Devices holding a sensitive area"
          columns={heldColumns}
          rows={lines.map((line) => ({
            person: <HolderCell names={props.names} line={line} />,
            device: line.device,
            area: scopeLabel(line.area),
            ends: line.expiresAt === null ? '' : formatDate(line.expiresAt),
            revoke: line.manageable || line.own ? <RevokeHoldControl line={line} /> : null,
          }))}
          bare
        />
      )}
    </Section>
  );
}

export function SensitiveHolds(props: {
  readonly names: Names;
  readonly review: HoldReview;
  readonly at: Date;
}) {
  const { requested, live } = props.review;
  if (requested.length === 0 && live.length === 0) return null;
  return (
    <>
      <Asked names={props.names} lines={requested} at={props.at} />
      <Held names={props.names} lines={live} />
    </>
  );
}
