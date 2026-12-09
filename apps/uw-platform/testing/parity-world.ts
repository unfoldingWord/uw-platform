import { viewSettingsSchema, type Principal } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { seedGrant, seedPage, seedPerson } from '@uw/db/test-seed';
import { seedSuggestionSet } from '@uw/db/test-suggestions';
import { createApp } from '../app.tsx';
import { ensureBuiltIns } from '../collections/builtins/seed.ts';
import { commentTask } from '../collections/task-commands.ts';
import { saveView } from '../collections/view-commands.ts';
import { noGateGitHub } from '../commands/person-deps.ts';
import { setFavourite } from '../pages/favourites.ts';
import { parityIds } from '../views/parity/paths.ts';
import { createAccessFixture, fixtureAccessEnv, type AccessFixture } from './access-keys.ts';
import { accepted, requestOf, rowIn } from './collections.ts';
import { personOn } from './kernel.ts';
import type { AppDeps } from '../deps.ts';
import { systemTimers } from '../timers.ts';

export const renderedAt = new Date('2026-11-21T12:00:00.000Z');
const grantedAt = new Date('2026-01-01T00:00:00.000Z');
const seededFrom = new Date('2026-11-21T09:00:00.000Z');

const parityAreas = ['00-09', '30-39'] as const;

export type ParityPerson = {
  readonly key: 'writer' | 'reader';
  readonly id: string;
  readonly email: string;
  readonly role: 'editor' | 'viewer';
};

export const parityPeople: readonly ParityPerson[] = [
  {
    key: 'writer',
    id: '0a000000-0000-4000-8000-000000000001',
    email: 'casey.writer@unfoldingword.org',
    role: 'editor',
  },
  {
    key: 'reader',
    id: '0a000000-0000-4000-8000-000000000002',
    email: 'blair.reader@unfoldingword.org',
    role: 'viewer',
  },
];

export type ParityWorld = {
  readonly writer: Principal;
  readonly reader: Principal;
  readonly task: string;
};

let serial = 0;

function nextId(prefix: string): string {
  serial += 1;
  return `${prefix}-0000-4000-8000-${serial.toString().padStart(12, '0')}`;
}

function minutesAfter(minutes: number): Date {
  return new Date(seededFrom.getTime() + minutes * 60_000);
}

async function seedPeople(db: Database): Promise<void> {
  for (const one of parityPeople) {
    await seedPerson(db, { id: one.id, email: one.email });
    for (const area of parityAreas) {
      await seedGrant(db, {
        id: nextId('0d000000'),
        personId: one.id,
        role: one.role,
        scopeKind: 'jd_area',
        scopeArea: area,
        grantedAt,
        expiresAt: null,
      });
    }
  }
}

let access: Promise<AccessFixture> | null = null;

function depsAt(db: Database, keys: AccessFixture, at: Date): AppDeps {
  return {
    openDatabase: () => ({ db, ping: async () => undefined, release: async () => undefined }),
    accessKeys: () => keys.keys,
    newId: () => crypto.randomUUID(),
    sink: () => undefined,
    clock: { now: () => at },
    timers: systemTimers,
    fetch: () => Promise.reject(new Error('no network while seeding the parity world')),
  };
}

async function command(db: Database, email: string, body: Record<string, unknown>, at: Date) {
  access ??= createAccessFixture();
  const keys = await access;
  const token = await keys.sign({ email });
  const sent = await createApp(depsAt(db, keys, at), noGateGitHub).request(
    `/api/pages/commands/${String(body['command'])}`,
    {
      method: 'POST',
      body: JSON.stringify({ requestId: nextId('0e000000'), ...body }),
      headers: { 'cf-access-jwt-assertion': token, 'content-type': 'application/json' },
    },
    fixtureAccessEnv,
  );
  const reply = (await sent.json()) as { status?: string };
  if (reply.status !== 'accepted') throw new Error(`${String(body['command'])} ${sent.status}`);
}

type Filed = {
  readonly id: string;
  readonly category: string;
  readonly title: string;
  readonly bodyMd: string;
  readonly parentId: string | null;
};

function pageBody(page: Filed) {
  return {
    pageId: page.id,
    jdArea: `${page.category[0] ?? '0'}0-${page.category[0] ?? '0'}9`,
    slug: `parity-${page.id.slice(-4)}`,
    title: page.title,
    parentId: page.parentId,
    frontmatter: { jd_category: page.category },
    bodyMd: page.bodyMd,
    status: 'active',
  };
}

const safeguarding = { enforcement: 'required', effective_from: '2026-01-01' };

const strategyFirst = '## Why\n\nWe serve the church in every language.\n\n- Listen\n- Equip';
const strategyNow = `${strategyFirst}\n- Release\n\nSee [Innovation](/pages/${parityIds.innovation}).`;

const filed: readonly Filed[] = [
  {
    id: parityIds.strategy,
    category: '01',
    title: '01.12 Strategic Intents',
    bodyMd: strategyFirst,
    parentId: null,
  },
  {
    id: parityIds.innovation,
    category: '01',
    title: 'Innovation',
    bodyMd: 'New ways to serve.',
    parentId: parityIds.strategy,
  },
  {
    id: parityIds.security,
    category: '01',
    title: '01.47 Security Guidelines',
    bodyMd: 'Lock the door.',
    parentId: null,
  },
  {
    id: parityIds.runbook,
    category: '31',
    title: '31.04 Tunnel Runbook',
    bodyMd: '1. Start the tunnel\n2. Check the probe',
    parentId: null,
  },
];

async function seedPages(db: Database, email: string): Promise<void> {
  for (const [index, page] of filed.entries()) {
    const created = { command: 'create_page', type: 'knowledge', ...pageBody(page) };
    await command(db, email, created, minutesAfter(index));
  }
  const strategy = filed[0];
  if (strategy === undefined) return;
  const updated = { ...pageBody({ ...strategy, bodyMd: strategyNow }), expectedVersion: 1 };
  await command(db, email, { command: 'update_page', ...updated }, minutesAfter(10));
}

const reviewNote = {
  kind: 'comment',
  anchor: { start: 0, end: 0, exact: '', prefix: '', suffix: '' },
  text: '',
  note: 'Name who releases each language.',
};

async function seedPolicy(db: Database): Promise<void> {
  await seedPage(db, {
    id: parityIds.policy,
    type: 'policy',
    status: 'active',
    jdArea: '00-09',
    slug: 'parity-safeguarding',
    title: '01.30 Safeguarding',
    bodyMd: 'Two adults are present.',
    frontmatter: safeguarding,
  });
}

async function seedWaiting(db: Database, writer: Principal): Promise<void> {
  const email = writer.email ?? '';
  await seedPolicy(db);
  const review = { pageId: parityIds.strategy, baseVersion: 2, name: 'Release wording' };
  await command(
    db,
    email,
    { command: 'propose_review_set', ...review, changes: [reviewNote] },
    minutesAfter(30),
  );
  await seedSuggestionSet(db, {
    pageId: parityIds.policy,
    proposedBy: 'agent:builder',
    title: '01.30 Safeguarding',
    frontmatter: safeguarding,
    bodyMd: 'Two named adults are present.',
    at: minutesAfter(31),
  });
  await setFavourite(db, writer, { pageId: parityIds.strategy, on: true }, minutesAfter(32));
}

async function seedComments(db: Database, world: ParityWorld): Promise<void> {
  const said = [
    [world.writer, 'Can we add a line on release?'],
    [world.reader, 'Agreed, release belongs here.'],
  ] as const;
  for (const [index, [who, bodyMd]] of said.entries()) {
    const body = {
      command: 'comment_page',
      commentId: nextId('0f000000'),
      pageId: parityIds.strategy,
      bodyMd,
      quote: null,
    };
    await command(db, who.email ?? '', body, minutesAfter(20 + index));
  }
}

const calendarView = viewSettingsSchema.parse({
  name: 'Due dates',
  layout: 'calendar',
  scope: 'shared',
  dateProperty: 'due',
});

async function seedTasks(db: Database, writer: Principal, reader: Principal): Promise<string> {
  const task = await rowIn(db, writer, {
    collection: 'tasks',
    jdArea: '30-39',
    title: 'Move staging to the tunnel',
    values: {
      status: 'in_progress',
      due: '2026-11-25',
      description: 'Point Hyperdrive at the tunnel.\n\n- [x] Create the tunnel\n- [ ] Two deploys',
    },
  });
  await rowIn(db, writer, {
    collection: 'tasks',
    jdArea: '00-09',
    title: 'Write the onboarding guide',
    values: { status: 'open', due: '2026-11-27' },
  });
  const comment = {
    command: 'comment_task' as const,
    requestId: nextId('0e000000'),
    commentId: nextId('0f000000'),
    taskId: task,
    bodyMd: 'The tunnel is up.',
  };
  accepted(await commentTask(db, comment, requestOf(reader, renderedAt)));
  return task;
}

async function seedCalendar(db: Database, writer: Principal): Promise<void> {
  const view = {
    command: 'save_view' as const,
    requestId: nextId('0e000000'),
    collection: 'tasks',
    viewId: parityIds.calendar,
    settings: calendarView,
  };
  accepted(await saveView(db, view, requestOf(writer, renderedAt)));
}

export async function parityWorld(db: Database): Promise<ParityWorld> {
  serial = 0;
  await ensureBuiltIns(db, renderedAt);
  await seedPeople(db);
  const [writerSeed, readerSeed] = parityPeople;
  if (writerSeed === undefined || readerSeed === undefined) throw new Error('no people');
  const writer = await personOn(db, writerSeed.id, writerSeed.email, renderedAt);
  const reader = await personOn(db, readerSeed.id, readerSeed.email, renderedAt);
  await seedPages(db, writer.email ?? '');
  const task = await seedTasks(db, writer, reader);
  await seedCalendar(db, writer);
  const world = { writer, reader, task };
  await seedComments(db, world);
  await seedWaiting(db, writer);
  return world;
}
