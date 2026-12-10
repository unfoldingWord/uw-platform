import { formatInstant } from '@uw/core/dates';
import { TIMER_DATE_TOKEN, TIMER_TITLE_LIMIT } from '@uw/contracts';
import type { AgentsView, TimerRow } from '@uw/harness';
import { Button } from '@uw/ui/components/button.tsx';
import { CommandForm } from '@uw/ui/components/command-form.tsx';
import { EmptyState } from '@uw/ui/components/empty-state.tsx';
import { fieldControl, fieldLabel, SelectField, TextField } from '@uw/ui/components/field.tsx';
import { Section } from '@uw/ui/components/section.tsx';
import { Table } from '@uw/ui/components/table.tsx';
import { domId } from '@uw/ui/components/text.ts';
import { itemPath } from './paths.ts';

const link =
  'font-semibold text-accent-text no-underline outline-offset-2 outline-accent-text hover:underline focus-visible:outline-2';

const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const MONTH_DAYS = 28;

const columns = [
  { key: 'agent', label: 'Agent' },
  { key: 'when', label: 'Runs' },
  { key: 'title', label: 'Item title' },
  { key: 'next', label: 'Next run' },
  { key: 'last', label: 'Last item' },
  { key: 'clear', label: 'Clear' },
];

function clockOf(atMinute: number): string {
  const hours = String(Math.floor(atMinute / 60)).padStart(2, '0');
  const minutes = String(atMinute % 60).padStart(2, '0');
  return `${hours}:${minutes} UTC`;
}

export function cadenceWords(timer: TimerRow): string {
  const clock = clockOf(timer.atMinute);
  if (timer.every === 'week') return `Every ${weekdays[timer.weekday ?? 0]} at ${clock}`;
  if (timer.every === 'month') return `On day ${timer.monthDay ?? 1} of each month at ${clock}`;
  return `Every day at ${clock}`;
}

function agentTitle(view: AgentsView, persona: string): string {
  return view.agents.find((agent) => agent.identity === persona)?.title ?? persona;
}

function Clear(props: { readonly view: AgentsView; readonly timer: TimerRow }) {
  const { view, timer } = props;
  return (
    <CommandForm harnessId={view.harness.id} command="clear_timer" itemId={timer.id}>
      <input type="hidden" name="persona" value={timer.persona} />
      <Button
        type="submit"
        size="sm"
        label={`Clear the timer for ${agentTitle(view, timer.persona)}`}
      >
        Clear
      </Button>
    </CommandForm>
  );
}

function rowOf(view: AgentsView, timer: TimerRow) {
  return {
    agent: agentTitle(view, timer.persona),
    when: cadenceWords(timer),
    title: timer.title,
    next: formatInstant(timer.nextRunAt),
    last:
      timer.lastItemId === null ? (
        'None yet'
      ) : (
        <a href={itemPath(view.harness.id, timer.lastItemId)} class={link}>
          Open
        </a>
      ),
    clear: view.admin ? <Clear view={view} timer={timer} /> : null,
  };
}

function AtField(props: { readonly scope: string }) {
  const id = domId('field', 'at', props.scope);
  return (
    <div class="flex min-w-0 flex-col gap-1">
      <label for={id} class={fieldLabel}>
        At (UTC)
      </label>
      <input id={id} type="time" name="at" value="06:00" required class={fieldControl} />
    </div>
  );
}

function CadenceFields(props: { readonly scope: string }) {
  const { scope } = props;
  return (
    <>
      <SelectField
        name="every"
        label="How often"
        scope={scope}
        choices={[
          { value: 'day', label: 'Every day' },
          { value: 'week', label: 'Every week' },
          { value: 'month', label: 'Every month' },
        ]}
      />
      <SelectField
        name="weekday"
        label="Day of the week"
        scope={scope}
        hint="Used when it runs every week."
        choices={weekdays.map((day, index) => ({ value: String(index), label: day }))}
      />
      <SelectField
        name="day"
        label="Day of the month"
        scope={scope}
        hint="Used when it runs every month."
        choices={Array.from({ length: MONTH_DAYS }, (_, index) => ({
          value: String(index + 1),
          label: String(index + 1),
        }))}
      />
    </>
  );
}

function SetForm(props: { readonly view: AgentsView }) {
  const { view } = props;
  const agents = view.agents
    .filter((agent) => agent.status === 'active' && agent.runShape !== 'external-run')
    .map((agent) => ({ value: agent.identity, label: agent.title }));
  if (agents.length === 0) {
    return (
      <p class="m-0 text-sm text-text-3">
        A live agent that runs on the platform is needed before a timer can be set.
      </p>
    );
  }
  const scope = `${view.harness.id}-timer`;
  return (
    <CommandForm harnessId={view.harness.id} command="set_timer">
      <SelectField name="persona" label="Agent" scope={scope} choices={agents} />
      <CadenceFields scope={scope} />
      <AtField scope={scope} />
      <TextField
        name="title"
        label="Item title"
        scope={scope}
        required
        maxLength={TIMER_TITLE_LIMIT}
        hint={`Write ${TIMER_DATE_TOKEN} where the day it runs should go.`}
      />
      <Button type="submit">Set timer</Button>
    </CommandForm>
  );
}

export function Timers(props: { readonly view: AgentsView; readonly timers: readonly TimerRow[] }) {
  const { view, timers } = props;
  return (
    <Section title="Timers" sub="Add an item for an agent on a regular schedule">
      {timers.length === 0 ? (
        <EmptyState
          title="No timers on this workflow"
          text="An admin sets one for a live agent with a standing permission to iterate."
        />
      ) : (
        <Table
          caption="Timers"
          columns={columns}
          rows={timers.map((timer) => rowOf(view, timer))}
          bare
        />
      )}
      {view.admin ? <SetForm view={view} /> : null}
      <p class="m-0 text-sm text-text-3">
        Each agent has at most one timer here; setting a new one replaces it. A timer adds an item
        only while the agent holds a live standing permission to iterate and its last item is done.
        Every skipped run is recorded.
      </p>
    </Section>
  );
}
