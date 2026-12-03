import { engineSchema, runShapeSchema } from '@uw/contracts';
import { formatMoney } from '@uw/core/money';
import type { ActivationCheck, PersonaDashboard } from '@uw/harness';
import { Button } from '@uw/ui/components/button.tsx';
import { fieldLabel, SelectField, TextAreaField, TextField } from '@uw/ui/components/field.tsx';
import { Note } from '@uw/ui/components/note.tsx';
import { Section } from '@uw/ui/components/section.tsx';
import { SegmentedControl } from '@uw/ui/components/segmented-control.tsx';
import { reasonText } from '@uw/ui/components/text.ts';
import {
  actionGroups,
  checkWords,
  engineWord,
  lockedActions,
  notBuiltActions,
  otherServedActions,
  runShapeWord,
  type ActionWords,
} from './agent-words.ts';
import { personaPath } from './paths.ts';
import { ActivateForm, type SavedToolset } from './persona-controls.tsx';

const box = 'mt-1 outline-offset-2 outline-accent-text focus-visible:outline-2';
const groupTitle = `m-0 mb-1 ${fieldLabel}`;

function changeWords(held: boolean, running: boolean | null, waiting: number): string | null {
  if (running === null || running === held) return null;
  return held
    ? `Added in version ${String(waiting)}. Runs can't use it until that version is activated.`
    : `Removed in version ${String(waiting)}. Runs can still use it until that version is activated.`;
}

function Action(props: {
  readonly words: ActionWords;
  readonly held: boolean;
  readonly offered: boolean;
  readonly running: boolean | null;
  readonly waiting: number;
}) {
  const { words } = props;
  const change = changeWords(props.held, props.running, props.waiting);
  return (
    <label class="flex items-start gap-2 py-1 text-sm">
      <input
        type="checkbox"
        name="verb"
        value={words.name}
        checked={props.held}
        disabled={!props.offered}
        class={box}
      />
      <span class="flex min-w-0 flex-col">
        <span class="font-semibold text-text">{words.label}</span>
        {words.detail === '' ? null : <span class="text-xs text-text-3">{words.detail}</span>}
        {change === null ? null : (
          <span class="text-xs text-text-2" data-change={words.name}>
            {change}
          </span>
        )}
      </span>
    </label>
  );
}

function keyringWords(dashboard: PersonaDashboard): string {
  const { runningToolset, activatedVersion, page } = dashboard;
  if (runningToolset === null || activatedVersion === null) {
    return 'Its keyring. An action not ticked here is impossible for it, whatever its instructions say.';
  }
  return `Ticks show version ${String(page.version)}, which is waiting for activation. Runs use version ${String(activatedVersion)} until a person activates it; an action not allowed in version ${String(activatedVersion)} is impossible for it, whatever its instructions say. Actions that differ are marked.`;
}

function Unavailable(props: {
  readonly label: string;
  readonly why: string;
  readonly struck: boolean;
}) {
  return (
    <label class="flex items-start gap-2 py-1 text-sm opacity-70">
      <input type="checkbox" disabled class={box} />
      <span class="flex min-w-0 flex-col">
        <span class={`font-semibold text-text ${props.struck ? 'line-through' : ''}`}>
          {props.label}
        </span>
        <span class="text-xs text-text-3">{props.why}</span>
      </span>
    </label>
  );
}

function Actions(props: { readonly dashboard: PersonaDashboard }) {
  const { dashboard } = props;
  const held = new Set(dashboard.toolset);
  const running = dashboard.runningToolset === null ? null : new Set(dashboard.runningToolset);
  const offered = new Set<string>(dashboard.canEdit ? (dashboard.toolsetOptions ?? []) : []);
  const groups = [...actionGroups, { title: 'Other', actions: otherServedActions() }];
  return (
    <fieldset class="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
      <legend class="mb-1 p-0 text-base font-semibold text-text">Actions it may take</legend>
      <p class="m-0 text-sm text-text-3">{keyringWords(dashboard)}</p>
      {groups
        .filter((group) => group.actions.length > 0)
        .map((group) => (
          <div>
            <p class={groupTitle}>{group.title}</p>
            {group.actions.map((words) => (
              <Action
                words={words}
                held={held.has(words.name)}
                offered={offered.has(words.name)}
                running={running === null ? null : running.has(words.name)}
                waiting={dashboard.page.version}
              />
            ))}
          </div>
        ))}
      <div>
        <p class={groupTitle}>Not available yet</p>
        {notBuiltActions().map((words) => (
          <Unavailable
            label={words.label}
            why="Not available yet: its module isn't built."
            struck={false}
          />
        ))}
      </div>
      <div>
        <p class={groupTitle}>Locked</p>
        {lockedActions.map((name) => (
          <Unavailable label={name} why="Locked: never available to any agent." struck />
        ))}
      </div>
    </fieldset>
  );
}

function dollars(minor: number): string {
  const cents = String(minor % 100).padStart(2, '0');
  return `${Math.floor(minor / 100)}.${cents}`;
}

function RunsOn(props: { readonly dashboard: PersonaDashboard }) {
  const { frontmatter } = props.dashboard;
  return (
    <div class="flex flex-col gap-1">
      <p class={groupTitle}>Runs on</p>
      <SegmentedControl
        name="run_shape"
        legend="Runs on"
        selected={frontmatter.run_shape}
        choices={runShapeSchema.options.map((shape) => ({
          value: shape,
          label: runShapeWord(shape),
        }))}
      />
      <p class="m-0 text-xs text-text-3">
        Platform runs are paid from the shared cap. Runs on people's own Claude Code use their
        subscription.
      </p>
    </div>
  );
}

function Settings(props: { readonly dashboard: PersonaDashboard }) {
  const { dashboard } = props;
  const { frontmatter } = dashboard;
  const scope = dashboard.page.id;
  return (
    <div class="flex min-w-0 flex-col gap-4">
      <RunsOn dashboard={dashboard} />
      <SelectField
        name="engine"
        label="Engine"
        scope={scope}
        selected={frontmatter.engine}
        choices={engineSchema.options.map((engine) => ({
          value: engine,
          label: engineWord(engine),
        }))}
      />
      <TextField
        name="model"
        label="Model"
        scope={scope}
        value={frontmatter.model}
        maxLength={200}
      />
      <TextField
        name="budget"
        label="Monthly budget (US dollars)"
        scope={scope}
        value={dollars(frontmatter.budget.monthly_minor)}
        maxLength={12}
        hint={`Now ${formatMoney({ amountMinor: frontmatter.budget.monthly_minor, currency: 'USD' })} a month.`}
      />
      <TextAreaField
        name="bodyMd"
        label="Instructions"
        scope={scope}
        value={dashboard.bodyMd}
        rows={10}
        maxLength={100_000}
        hint="The agent page's text. Each stage's own instructions are added when a run reads its item."
      />
    </div>
  );
}

function Outcome(props: { readonly saved: SavedToolset | null }) {
  const { saved } = props;
  if (saved === null) return <p role="status" class="m-0 text-sm text-text-3"></p>;
  if ('accepted' in saved) return <Note>Saved. The checks below have run again.</Note>;
  return (
    <p role="status" class="m-0 text-sm text-text-3">
      {reasonText(saved.reason)}
    </p>
  );
}

function Buttons(props: {
  readonly dashboard: PersonaDashboard;
  readonly saved: SavedToolset | null;
}) {
  const { dashboard } = props;
  if (!dashboard.canEdit) return <Outcome saved={props.saved} />;
  return (
    <div class="flex flex-wrap items-center gap-3">
      <Button type="submit" variant="human">
        Save and re-check
      </Button>
      {dashboard.page.status === 'retired' ? null : (
        <Button type="submit" name="retire" value="retire">
          Retire
        </Button>
      )}
      <Outcome saved={props.saved} />
    </div>
  );
}

export function JobCard(props: {
  readonly dashboard: PersonaDashboard;
  readonly requestId: string;
  readonly saved: SavedToolset | null;
}) {
  const { dashboard } = props;
  const { page } = dashboard;
  return (
    <Section title="Job card" sub="What it may do, what it runs on and its instructions">
      {dashboard.canEdit ? null : (
        <Note>
          {`Only admins of area ${dashboard.harness.jdArea} can change an agent. You can see what it may do.`}
        </Note>
      )}
      <form method="post" action={`${personaPath(page.id)}/toolset`} class="flex flex-col gap-4">
        <input type="hidden" name="expectedVersion" value={String(page.version)} />
        <input type="hidden" name="requestId" value={props.requestId} />
        <fieldset
          disabled={!dashboard.canEdit}
          class="m-0 flex min-w-0 flex-col gap-7 border-0 p-0"
        >
          <legend class="sr-only">{`What ${page.title} may do`}</legend>
          <Actions dashboard={dashboard} />
          <Settings dashboard={dashboard} />
        </fieldset>
        {dashboard.activatedVersion !== null && page.status !== 'retired' && dashboard.canEdit ? (
          <p class="m-0 text-sm text-text-3">
            {`Saving a change keeps it running on version ${String(dashboard.activatedVersion)} until a person activates the new version.`}
          </p>
        ) : null}
        <Buttons dashboard={dashboard} saved={props.saved} />
      </form>
    </Section>
  );
}

function CheckRow(props: { readonly check: ActivationCheck }) {
  const { check } = props;
  const mark = check.passed === null ? '–' : check.passed ? '✓' : '✗';
  const tone = check.passed === null ? 'text-text-3' : check.passed ? 'text-ok-text' : 'text-text';
  return (
    <li
      class="flex items-start gap-2 text-sm"
      data-check={check.key}
      data-passed={String(check.passed)}
    >
      <span class={`font-semibold ${tone}`} aria-hidden="true">
        {mark}
      </span>
      <span class="flex min-w-0 flex-col">
        <span class="text-text">{checkWords[check.key]}</span>
        {check.passed === false && check.message !== null ? (
          <span class="text-xs text-text-3">{check.message}</span>
        ) : null}
        {check.passed === null ? (
          <span class="text-xs text-text-3">Checked when an admin puts it live.</span>
        ) : null}
      </span>
    </li>
  );
}

function WaitingVersion(props: { readonly dashboard: PersonaDashboard }) {
  const { page, activatedVersion } = props.dashboard;
  if (activatedVersion === null || page.version <= activatedVersion || page.status === 'retired') {
    return null;
  }
  return (
    <p class="m-0 text-sm text-text-3">
      Runs use version {activatedVersion}, the one a person activated. Version {page.version} is
      waiting for activation.
    </p>
  );
}

export function Checks(props: { readonly dashboard: PersonaDashboard }) {
  const { dashboard } = props;
  return (
    <Section title="Checks before it goes live" sub="Run again every time you open or save it">
      <ul class="m-0 flex list-none flex-col gap-2 p-0">
        {dashboard.checks.map((check) => (
          <CheckRow check={check} />
        ))}
      </ul>
      <WaitingVersion dashboard={dashboard} />
      {dashboard.canActivate ? <ActivateForm dashboard={dashboard} /> : null}
    </Section>
  );
}
