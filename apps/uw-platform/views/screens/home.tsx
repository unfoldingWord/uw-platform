import type { Context } from 'hono';
import type { HandOffReason } from '@uw/contracts';
import type { Child } from 'hono/jsx';
import { formatDate, formatInstant } from '@uw/core/dates';
import { formatCount } from '@uw/core/money';
import { FAILED_RUNS_LIMIT, type FlowView, type WaitingRow } from '@uw/harness';
import { Badge } from '@uw/ui/components/badge.tsx';
import { Button } from '@uw/ui/components/button.tsx';
import { EmptyState } from '@uw/ui/components/empty-state.tsx';
import { Kpi } from '@uw/ui/components/kpi.tsx';
import { ListRow, RowList } from '@uw/ui/components/list-row.tsx';
import { Section } from '@uw/ui/components/section.tsx';
import { OverviewShape } from '@uw/ui/shapes/overview.tsx';
import { Sparkline } from '@uw/ui/components/chart.tsx';
import { HumanTile, humanBar } from '@uw/ui/components/human-action.tsx';
import { Icon } from '@uw/ui/components/icon.tsx';
import type { IconName } from '@uw/ui/generated/icons';
import { Note } from '@uw/ui/components/note.tsx';
import { reasonText } from '@uw/ui/components/text.ts';
import type { AppEnv } from '../../deps.ts';
import { handedCapNote, lapsedCapNote, parkedCapNote } from '../parts/caps.ts';
import { liveCursors } from '../parts/cursors.ts';
import { renderScreen, screenKernel, screenRefusal, type ScreenKernel } from '../parts/frame.tsx';
import {
  queuePath,
  flowPath,
  gatePath,
  homePath,
  itemPath,
  pagePath,
  suggestedTasksPath,
} from '../parts/paths.ts';
import { pageLink } from '../parts/page-shown.ts';
import { reviewDueFor, type LapsedPage } from '../../pages/verification.ts';
import { suggestedTaskCount } from '../../comms/lists/suggested-tasks.ts';
import { moduleCodes } from '../parts/names.ts';
import { pageNames } from '../parts/names.ts';
import { suggestedTasks } from '../parts/suggested-tasks.tsx';
import { cursorParam } from '../parts/task-lines.tsx';

const REFRESH_EVERY_MS = 60_000;

function handOffText(why: HandOffReason, rounds: number | null): string {
  switch (why) {
    case 'review_rounds_exhausted':
      return `after ${roundsText(rounds ?? 0)} review rounds`;
    case 'engine_refused':
      return 'because an engine refused it';
    case 'review_unreadable':
      return 'because its review could not be read';
    case 'plan_unreadable':
      return 'because its plan could not be read';
  }
}

function personName(email: string | null): string | null {
  const first = (email ?? '').split('@')[0]?.split(/[._-]+/)[0] ?? '';
  return first === '' ? null : first.charAt(0).toUpperCase() + first.slice(1);
}

function greeting(name: string | null): string {
  return name === null ? 'Hello' : `Hello, ${name}`;
}
const focus = 'outline-offset-2 outline-accent-text focus-visible:outline-2';

type Shown = {
  readonly href: string;
  readonly text: string;
  readonly harnessId: string;
  readonly kind: WaitingRow['kind'];
  readonly sub: string;
};

function lapsedText(
  row: Extract<WaitingRow, { kind: 'delegation_lapsed' }>,
  viewer: string | null,
): string {
  const { harness, delegation } = row;
  const lapsed = formatInstant(delegation.lapsedAt ?? delegation.expiresAt);
  if (delegation.personId === viewer) {
    return `Your delegation to ${delegation.persona} on ${harness.title} lapsed ${lapsed}`;
  }
  return `A delegation to ${delegation.persona} on ${harness.title} lapsed ${lapsed} because its person no longer holds admin`;
}

const roundWords: ReadonlyMap<number, string> = new Map([[3, 'three']]);

function roundsText(rounds: number): string {
  return roundWords.get(rounds) ?? formatCount(rounds);
}

function numberOf(item: { readonly issue: { readonly number: number } | null }): number | null {
  return item.issue === null ? null : item.issue.number;
}

function subOf(harness: string, number: number | null): string {
  return number === null ? harness : `${harness} · #${number}`;
}

function shown(row: WaitingRow, viewer: string | null): Shown {
  if (row.kind === 'gate') {
    const { harness, stage, item } = row.gate;
    return {
      href: gatePath(harness.id, item.itemId),
      text: `Decide ${item.title} at ${stage.title}`,
      harnessId: harness.id,
      kind: row.kind,
      sub: subOf(harness.title, numberOf(item)),
    };
  }
  if (row.kind === 'delegation_lapsed') {
    return {
      href: flowPath(row.harness.id),
      text: lapsedText(row, viewer),
      harnessId: row.harness.id,
      kind: row.kind,
      sub: `${row.delegation.persona} can't act for you until you delegate again`,
    };
  }
  if (row.kind === 'handed_to_person') {
    return {
      href: itemPath(row.harness.id, row.item.itemId),
      text: `${row.item.title} was handed to you ${handOffText(row.why, row.rounds)}`,
      harnessId: row.harness.id,
      kind: row.kind,
      sub: subOf(row.harness.title, numberOf(row.item)),
    };
  }
  const why = reasonText(row.run.failure ?? 'run_failed');
  return {
    href: itemPath(row.harness.id, row.item.itemId),
    text: `A run failed on ${row.item.title}: ${why}`,
    harnessId: row.harness.id,
    kind: row.kind,
    sub: subOf(row.harness.title, numberOf(row.item)),
  };
}

function waitingSummary(count: number, capped: boolean, uncounted: number) {
  const number = formatCount(count);
  const value = capped ? `At least ${number}` : number;
  const head = `${value} ${count === 1 ? 'thing is' : 'things are'} waiting on you`;
  const lede =
    uncounted === 0
      ? head
      : `${head}, not counting ${formatCount(uncounted)} on pull requests by bot accounts`;
  return { value, lede };
}

const cappedNote = `At least ${formatCount(FAILED_RUNS_LIMIT)} runs failed on your items in the last 7 days. The newest ${formatCount(FAILED_RUNS_LIMIT)} are listed.`;

type Caps = {
  readonly failedRunsCapped: boolean;
  readonly gatesCapped: boolean;
  readonly lapsedCapped: boolean;
  readonly handedCapped: boolean;
};

function capNotes(waiting: Caps): readonly string[] {
  const notes: string[] = [];
  if (waiting.failedRunsCapped) notes.push(cappedNote);
  if (waiting.gatesCapped) notes.push(parkedCapNote);
  if (waiting.lapsedCapped) notes.push(lapsedCapNote);
  if (waiting.handedCapped) notes.push(handedCapNote);
  return notes;
}

const tileIcons = new Map<WaitingRow['kind'], IconName>([
  ['handed_to_person', 'robot'],
  ['run_failed', 'robot'],
  ['delegation_lapsed', 'clock'],
]);

function Tile(props: { readonly kind: WaitingRow['kind'] }) {
  if (props.kind === 'gate') return <HumanTile />;
  return (
    <span class="grid size-size-5 shrink-0 place-items-center rounded-full bg-raised text-text-2">
      <Icon name={tileIcons.get(props.kind) ?? 'circle-dot'} size={2} />
    </span>
  );
}

function WaitingList(props: { readonly rows: readonly Shown[] }) {
  return (
    <RowList label="Waiting on you">
      {props.rows.map((row) => (
        <ListRow
          lead={<Tile kind={row.kind} />}
          title={row.text}
          href={row.href}
          meta={row.sub}
          trail={row.kind === 'gate' ? <Badge tone="person">Gate</Badge> : undefined}
        />
      ))}
    </RowList>
  );
}

function WaitingSection(props: {
  readonly rows: readonly Shown[];
  readonly notes: readonly string[];
  readonly waiting: string;
}) {
  const count = props.rows.length;
  return (
    <Section
      title="Waiting on you"
      sub={
        count === 0
          ? 'an agent cannot advance these'
          : `${props.waiting} · an agent cannot advance these`
      }
    >
      {props.notes.map((note) => (
        <Note>{note}</Note>
      ))}
      {count === 0 && props.notes.length === 0 ? (
        <EmptyState
          title="Nothing is waiting on you right now."
          text="Items a stage holds for your decision will appear here."
        />
      ) : null}
      {count === 0 ? null : <WaitingList rows={props.rows} />}
    </Section>
  );
}

function ToReview(props: { readonly pages: readonly LapsedPage[]; readonly at: Date }) {
  if (props.pages.length === 0) return null;
  const today = formatDate(props.at);
  return (
    <Section
      title="Pages to review"
      sub="You own these, and their verification has lapsed or soon will"
    >
      <ul data-review="" class="m-0 flex list-none flex-col gap-2 p-0">
        {props.pages.map((page) => (
          <li class="flex flex-wrap items-baseline gap-2">
            <a href={pagePath(page.id)} class={pageLink}>
              {page.title}
            </a>
            <span class="text-sm text-text-3">
              {page.until < today ? `lapsed on ${page.until}` : `lapses on ${page.until}`}
            </span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

type WorkflowCard = {
  readonly flow: FlowView;
  readonly runs: readonly number[];
  readonly waiting: number;
};

function StageBars(props: { readonly flow: FlowView }) {
  const most = Math.max(1, ...props.flow.stages.map((stage) => stage.count));
  const height = (count: number): string => {
    if (count === 0) return 'h-size-1';
    return count * 2 >= most ? 'h-size-5' : 'h-size-3';
  };
  return (
    <ol aria-label="Items by stage" class="m-0 flex h-size-5 list-none items-end gap-1 p-0">
      {props.flow.stages.map(({ stage, count }) => (
        <li
          title={`${stage.title}: ${count}`}
          class={`flex-1 rounded-sm ${height(count)} ${stage.exitGate === 'human_approval' ? humanBar : 'bg-accent'}`}
        >
          <span class="sr-only">{`${stage.title}: ${count}`}</span>
        </li>
      ))}
    </ol>
  );
}

function HarnessCard(props: { readonly card: WorkflowCard }) {
  const { flow, runs, waiting } = props.card;
  const items = flow.stages.reduce((sum, stage) => sum + stage.count, 0);
  const moving = flow.stages.reduce((sum, stage) => sum + stage.held, 0);
  return (
    <li class="flex flex-col gap-3 border-b border-line-soft py-4 first:pt-0 last:border-b-0">
      <div class="flex flex-wrap items-baseline gap-2">
        <a
          href={queuePath(flow.harness.id)}
          class={`text-base font-semibold text-text no-underline hover:text-accent-text ${focus}`}
        >
          {flow.harness.title}
        </a>
        <span class="text-sm text-text-3">{`${flow.harness.template} template`}</span>
      </div>
      <StageBars flow={flow} />
      <div>
        <p class="m-0 mb-1 text-sm text-text-3">{`Runs, ${runs.length} days · ${formatCount(runs.reduce((a, b) => a + b, 0))}`}</p>
        <Sparkline
          id={`spark-${flow.harness.key}`}
          label={`Runs per day on ${flow.harness.title}`}
          values={runs}
        />
      </div>
      <p class="m-0 flex flex-wrap gap-x-4 text-sm text-text-3">
        <span>{`${formatCount(items)} items`}</span>
        <span>{`${formatCount(moving)} in progress`}</span>
        <span>{`${formatCount(waiting)} waiting on you`}</span>
      </p>
    </li>
  );
}

function HarnessCards(props: { readonly cards: readonly WorkflowCard[] }) {
  if (props.cards.length === 0) return null;
  return (
    <Section
      title="Workflows"
      headingId="harnesses-heading"
      sub={`${formatCount(props.cards.length)} in Agent Queues`}
    >
      <ul class="m-0 flex list-none flex-col p-0">
        {props.cards.map((card) => (
          <HarnessCard card={card} />
        ))}
      </ul>
    </Section>
  );
}

async function cardsOf(
  screen: ScreenKernel,
  waiting: readonly WaitingRow[],
): Promise<WorkflowCard[]> {
  const cards = await screen.kernel.views.flowCards(screen.caller, { at: screen.at });
  return cards.map(({ flow, runs }) => ({
    flow,
    runs,
    waiting: waiting.filter((row) => row.kind === 'gate' && row.gate.harness.id === flow.harness.id)
      .length,
  }));
}

function PushControl() {
  return (
    <Section title="Notifications" headingId="push-heading" tight attrs={{ 'data-push': '' }}>
      <p class="m-0 text-sm text-text-3">
        Get a notice on this device when something waits on you.
      </p>
      <div class="flex flex-wrap items-center gap-3">
        <Button attrs={{ 'data-push-toggle': '' }}>Turn on notifications on this device</Button>
        <p data-push-outcome role="status" class="m-0 text-sm text-text-3"></p>
      </div>
    </Section>
  );
}

const figureLink =
  'rounded-md text-text no-underline outline-offset-2 outline-accent-text focus-visible:outline-2';

function Suggested(props: { readonly count: number }) {
  return (
    <a href={suggestedTasksPath()} class={figureLink}>
      <Kpi
        label="Suggested tasks for you"
        value={formatCount(props.count)}
        detail="from meetings, chat and agents"
        person
      />
    </a>
  );
}

function Figures(props: {
  readonly waiting: string;
  readonly cards: readonly WorkflowCard[];
  readonly personal: Personal;
}) {
  const moving = props.cards.reduce(
    (sum, card) => sum + card.flow.stages.reduce((total, stage) => total + stage.held, 0),
    0,
  );
  return (
    <>
      <Kpi label="Waiting on you" value={props.waiting} person />
      <Kpi label="Workflows" value={formatCount(props.cards.length)} detail="in Agent Queues" />
      <Kpi label="In progress" value={formatCount(moving)} detail="items across workflows" />
      <Kpi
        label="Pages to review"
        value={formatCount(props.personal.toReview.length)}
        detail="verification lapsing"
      />
      <Suggested count={props.personal.suggested} />
    </>
  );
}

type Personal = {
  readonly toReview: readonly LapsedPage[];
  readonly suggested: number;
  readonly suggestedList: Child;
};

async function personalOf(c: Context<AppEnv>, screen: ScreenKernel): Promise<Personal> {
  const db = c.get('database')?.db ?? null;
  if (db === null) return { toReview: [], suggested: 0, suggestedList: null };
  const { actor } = screen.caller;
  return {
    toReview: await reviewDueFor(db, actor, screen.at),
    suggested: await suggestedTaskCount(db, actor, screen.at),
    suggestedList: await suggestedTasks(db, screen, cursorParam(c.req.query('suggested_after'))),
  };
}

export async function homeScreen(c: Context<AppEnv>): Promise<Response> {
  const screen = screenKernel(c);
  if (screen === null) return screenRefusal(c);
  const cursors = await screen.kernel.views.cursors(screen.caller, { at: screen.at });
  const waiting = await screen.kernel.views.waitingOn(screen.caller, { at: screen.at });
  const rows = waiting.rows.map((row) => shown(row, screen.caller.actor.personId));
  const notes = capNotes(waiting);
  const cards = await cardsOf(screen, waiting.rows);
  const person = personName(screen.caller.actor.email);
  const personal = await personalOf(c, screen);
  const harnesses = liveCursors(
    cursors,
    rows.map((row) => row.harnessId),
  );
  const spec = {
    title: pageNames.home,
    current: homePath(),
    code: moduleCodes.today,
    crumbs: [{ label: pageNames.home }],
    live: { screen: 'home' as const, harnesses, refreshEveryMs: REFRESH_EVERY_MS },
  };
  const summary = waitingSummary(
    rows.length - waiting.uncounted,
    notes.length > 0,
    waiting.uncounted,
  );
  return renderScreen(
    c,
    spec,
    <OverviewShape
      head={{
        eyebrow: `Today · ${formatDate(screen.at)}`,
        title: greeting(person),
        lede: rows.length === 0 ? undefined : summary.lede,
      }}
      figures={<Figures waiting={summary.value} cards={cards} personal={personal} />}
      side={
        <>
          <ToReview pages={personal.toReview} at={screen.at} />
          <PushControl />
        </>
      }
    >
      <WaitingSection rows={rows} notes={notes} waiting={summary.value} />
      {personal.suggestedList}
      <HarnessCards cards={cards} />
    </OverviewShape>,
  );
}
