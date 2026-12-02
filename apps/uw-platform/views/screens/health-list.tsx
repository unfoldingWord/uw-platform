import type { Context } from 'hono';
import type { Child } from 'hono/jsx';
import { formatInstant } from '@uw/core/dates';
import { formatCount, formatMoney } from '@uw/core/money';
import type { PlaneIndicator, PlaneRow } from '@uw/harness';
import { fieldLabel } from '@uw/ui/components/field.tsx';
import { Kpi } from '@uw/ui/components/kpi.tsx';
import { Note } from '@uw/ui/components/note.tsx';
import { Table, type Column } from '@uw/ui/components/table.tsx';
import { ListShape } from '@uw/ui/shapes/list.tsx';
import { reasonText } from '@uw/ui/components/text.ts';
import type { AppEnv } from '../../deps.ts';
import { sweepsBacking } from '../../health/agent-plane.ts';
import { renderScreen, screenKernel, screenRefusal, type ScreenKernel } from '../parts/frame.tsx';
import { indicatorText, statusOf } from '../parts/health-words.ts';
import { healthPath, pagePath } from '../parts/paths.ts';
import { pageLink } from '../parts/page-shown.ts';
import { moduleCodes } from '../parts/names.ts';
import { notFound } from './not-found.tsx';
import { titleCased, pageNames } from '../parts/names.ts';

type Breaker = {
  readonly level: 'open' | 'holding' | 'pausing';
  readonly spent: string;
  readonly cap: string;
  readonly percent: number;
};

type Listing = {
  readonly columns: readonly Column[];
  readonly rows: readonly Readonly<Record<string, Child>>[];
  readonly breaker?: Breaker;
};

const planeIndicators: ReadonlySet<string> = new Set<PlaneIndicator>([
  'spend',
  'runs_today',
  'live_delegations',
  'gate_refusals_week',
  'agent_writes',
  'stale_learnings',
  'contradictions',
  'reviewer_refutes',
  'silence_alarm',
  'held_by_person',
  'held_by_agent',
]);

const dateKeys: ReadonlySet<string> = new Set(['as of', 'review by', 'at', 'since']);

function isPlane(name: string): name is PlaneIndicator {
  return planeIndicators.has(name);
}

function cellText(value: string | number | null): string {
  if (value === null) return 'None';
  return typeof value === 'number' ? formatCount(value) : value;
}

function cellOf(row: PlaneRow, key: string, value: string | number | null): Child {
  if (key !== 'title' || row.pageId === undefined) return cellText(value);
  return (
    <a href={pagePath(row.pageId)} class={pageLink}>
      {cellText(value)}
    </a>
  );
}

async function planeListing(screen: ScreenKernel, indicator: PlaneIndicator): Promise<Listing> {
  const rows = await screen.kernel.views.planeList(screen.caller, indicator, { at: screen.at });
  const keys = [...new Set(rows.flatMap((row) => Object.keys(row.cells)))];
  return {
    columns: keys.map((key) => ({
      key,
      label: reasonText(key.replaceAll(' ', '_')),
      date: dateKeys.has(key),
    })),
    rows: rows.map((row) =>
      Object.fromEntries(
        Object.entries(row.cells).map(([key, value]) => [key, cellOf(row, key, value)]),
      ),
    ),
  };
}

async function breakerListing(screen: ScreenKernel): Promise<Listing> {
  const { reading, at } = await screen.kernel.breaker.state(screen.at);
  const columns = [
    { key: 'level', label: 'Level' },
    { key: 'spent', label: 'Spent' },
    { key: 'cap', label: 'Cap' },
    { key: 'percent', label: 'Percent' },
    { key: 'at', label: 'Read at', date: true },
  ];
  if (reading === null) return { columns, rows: [] };
  const money = (amountMinor: number) => formatMoney({ amountMinor, currency: reading.currency });
  const breaker = {
    level: reading.level,
    spent: money(reading.spentMinor),
    cap: money(reading.capMinor),
    percent: reading.percent,
  };
  const row = {
    level: reasonText(reading.level),
    spent: money(reading.spentMinor),
    cap: money(reading.capMinor),
    percent: `${reading.percent} percent`,
    at: at === null ? 'None' : formatInstant(new Date(at)),
  };
  return { columns, rows: [row], breaker };
}

async function sweepListing(c: Context<AppEnv>, screen: ScreenKernel): Promise<Listing> {
  const database = c.get('database');
  const harnesses = await screen.kernel.views.harnesses(screen.caller, { at: screen.at });
  const backing = new Set(harnesses.flatMap((harness) => harness.repository ?? []));
  const repos = database === null ? [] : await sweepsBacking(database.db, backing);
  return {
    columns: [
      { key: 'repository', label: 'Repository' },
      { key: 'outcome', label: 'Last sweep' },
      { key: 'at', label: 'Swept at', date: true },
      { key: 'through', label: 'Swept through', date: true },
    ],
    rows: repos.map((repo) => ({
      repository: repo.fullName,
      outcome: repo.lastSweep === null ? 'Never' : reasonText(repo.lastSweep.outcome),
      at: repo.lastSweep === null ? 'None' : formatInstant(new Date(repo.lastSweep.at)),
      through: repo.sweptThrough === null ? 'None' : formatInstant(repo.sweptThrough),
    })),
  };
}

function listingOf(
  c: Context<AppEnv>,
  screen: ScreenKernel,
  name: string,
): Promise<Listing> | null {
  if (isPlane(name)) return planeListing(screen, name);
  if (name === 'breaker') return breakerListing(screen);
  if (name === 'github_sweep') return sweepListing(c, screen);
  return null;
}

const levels = ['open', 'holding', 'pausing'] as const;

function BreakerFigures(props: { readonly breaker: Breaker }) {
  const { breaker } = props;
  return (
    <div class="grid grid-cols-1 gap-5 md:grid-cols-2">
      <Kpi
        label="Spent this month"
        value={breaker.spent}
        detail={`of the ${breaker.cap} cap · ${breaker.percent} percent`}
      />
      <div class="flex flex-col gap-2">
        <p class={`m-0 ${fieldLabel}`}>Level</p>
        <ol class="m-0 grid list-none grid-cols-3 gap-1 p-0">
          {levels.map((level) => (
            <li
              aria-current={level === breaker.level ? 'true' : undefined}
              class="rounded-md bg-raised px-3 py-2 text-center text-sm font-semibold text-text-3 aria-[current=true]:bg-ok aria-[current=true]:text-on-accent"
            >
              {reasonText(level)}
            </li>
          ))}
        </ol>
        <p class="m-0 text-sm text-text-3">
          Open lets runs start. Holding stops new runs. Pausing stops runs in progress.
        </p>
      </div>
    </div>
  );
}

async function sentenceOf(c: Context<AppEnv>, name: string): Promise<string | undefined> {
  const report = (await c.get('frameHealth')?.()) ?? null;
  const found = report?.indicators.find((indicator) => indicator.name === name);
  if (found === undefined) return undefined;
  return `${statusOf(found.status).words}: ${found.detail}`;
}

export async function healthListScreen(c: Context<AppEnv>): Promise<Response> {
  const screen = screenKernel(c);
  if (screen === null) return screenRefusal(c);
  const name = c.req.param('indicator') ?? '';
  const pending = listingOf(c, screen, name);
  if (pending === null) return notFound(c);
  const listing = await pending;
  const title = titleCased(indicatorText(name));
  const lede = await sentenceOf(c, name);
  const spec = {
    title,
    current: healthPath(),
    code: moduleCodes.health,
    crumbs: [
      { label: pageNames.infrastructure },
      { label: pageNames.health, href: healthPath() },
      { label: title },
    ],
  };
  return renderScreen(
    c,
    spec,
    <ListShape head={{ eyebrow: 'Health', title, lede }}>
      {listing.breaker === undefined ? null : <BreakerFigures breaker={listing.breaker} />}
      {listing.rows.length === 0 ? (
        <Note>Nothing to list for you here.</Note>
      ) : (
        <Table caption={title} columns={listing.columns} rows={listing.rows} />
      )}
    </ListShape>,
  );
}
