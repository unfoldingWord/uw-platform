import { setTimeout as pause } from 'node:timers/promises';
import { and, eq, ne, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { principalSchema, type Principal } from '@uw/contracts';
import { createClient, type Database } from '@uw/db/client';
import { pages } from '@uw/db/schema';
import { lockWaiters } from '@uw/db/store';
import { createMigratedDatabase } from '@uw/db/test-database';
import { seedGrant, seedHarness, seedItem, seedPage, seedPerson } from '@uw/db/test-seed';
import { kernelOn, personOn } from '../testing/kernel.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { writePageAsAgent } from './agent-write.ts';
import { createPage } from './store.ts';

const EDITOR = { id: '00000000-0000-4000-8000-000000003f01', email: 'subject@unfoldingword.org' };
const AREA = '80-89';
const SECOND = '70-79';
const HIDDEN = '10-19';
const ON = new Date('2026-12-01T12:00:00.000Z');
const ID = {
  harness: '00000000-0000-4000-8000-000000003f21',
  siblingHarness: '00000000-0000-4000-8000-000000003f24',
  spareHarness: '00000000-0000-4000-8000-000000003f25',
  spare: '00000000-0000-4000-8000-000000003f35',
  secondHarness: '00000000-0000-4000-8000-000000003f22',
  hiddenHarness: '00000000-0000-4000-8000-000000003f23',
  item: '00000000-0000-4000-8000-000000003f31',
  sibling: '00000000-0000-4000-8000-000000003f32',
  secondItem: '00000000-0000-4000-8000-000000003f33',
  hiddenItem: '00000000-0000-4000-8000-000000003f34',
  page: '00000000-0000-4000-8000-000000003f41',
  secondPage: '00000000-0000-4000-8000-000000003f42',
};

type Subject = { readonly item: string | null; readonly page: string | null };
type Entry = {
  readonly id: string;
  readonly label: string;
  readonly source: string;
  readonly confirmed_by?: string | null;
};

const onItem = (item: string): Subject => ({ item, page: null });

function entryOf(entry: Entry) {
  return { statement: `Statement ${entry.id}`, confirmed_by: null, as_of: '2026-12-01', ...entry };
}

async function grantOn(db: Database, area: string, id: string): Promise<void> {
  await seedGrant(db, {
    id,
    personId: EDITOR.id,
    role: 'editor',
    scopeKind: 'jd_area',
    scopeArea: area,
    grantedAt: new Date('2026-01-01T00:00:00.000Z'),
    expiresAt: null,
  });
}

async function editor(db: Database): Promise<Principal> {
  await seedPerson(db, EDITOR);
  await grantOn(db, AREA, '00000000-0000-4000-8000-000000003f02');
  await grantOn(db, SECOND, '00000000-0000-4000-8000-000000003f03');
  return personOn(db, EDITOR.id, EDITOR.email, ON);
}

function agentOf(person: Principal): Principal {
  return principalSchema.parse({ ...person, identity: 'agent:intake', kind: 'agent', email: null });
}

async function knowledge(db: Database, id: string, jdArea: string): Promise<void> {
  const slug = `facts-${id.slice(-4)}`;
  const frontmatter = { jd_category: jdArea.slice(0, 2) };
  await seedPage(db, {
    id,
    type: 'knowledge',
    status: 'active',
    jdArea,
    bodyMd: 'Facts.',
    slug,
    title: slug,
    frontmatter,
  });
}

async function seedRecords(db: Database): Promise<void> {
  await seedHarness(db, { id: ID.harness, key: 'intake', jdArea: AREA });
  await seedHarness(db, { id: ID.siblingHarness, key: 'intake-two', jdArea: AREA });
  await seedHarness(db, { id: ID.spareHarness, key: 'intake-three', jdArea: AREA });
  await seedItem(db, { id: ID.spare, harnessId: ID.spareHarness, stageId: crypto.randomUUID() });
  await seedHarness(db, { id: ID.secondHarness, key: 'second', jdArea: SECOND });
  await seedHarness(db, { id: ID.hiddenHarness, key: 'hidden', jdArea: HIDDEN });
  await seedItem(db, { id: ID.item, harnessId: ID.harness, stageId: crypto.randomUUID() });
  await seedItem(db, {
    id: ID.sibling,
    harnessId: ID.siblingHarness,
    stageId: crypto.randomUUID(),
  });
  await seedItem(db, {
    id: ID.secondItem,
    harnessId: ID.secondHarness,
    stageId: crypto.randomUUID(),
  });
  await seedItem(db, {
    id: ID.hiddenItem,
    harnessId: ID.hiddenHarness,
    stageId: crypto.randomUUID(),
  });
  await knowledge(db, ID.page, AREA);
  await knowledge(db, ID.secondPage, SECOND);
}

function ledgerCommand(pageId: string, subject: Subject, entries: readonly Entry[]) {
  return {
    command: 'create_page' as const,
    requestId: crypto.randomUUID(),
    pageId,
    jdArea: AREA,
    slug: `ledger-${pageId.slice(0, 8)}`,
    title: 'Ledger: a new product page',
    parentId: null,
    bodyMd: '',
    frontmatter: { subject, entries: entries.map(entryOf) },
    status: 'draft' as const,
    type: 'evidence_ledger' as const,
  };
}

function create(db: Database, actor: Principal, subject: Subject, entries: readonly Entry[] = []) {
  const command = ledgerCommand(crypto.randomUUID(), subject, entries);
  return createPage(db, actor, command, crypto.randomUUID(), ON);
}

type Save = {
  readonly pageId: string;
  readonly subject: Subject;
  readonly entries: readonly Entry[];
};

function save(db: Database, actor: Principal, { pageId, subject, entries }: Save) {
  const made = ledgerCommand(pageId, subject, entries);
  const page = {
    pageId,
    type: made.type,
    jdArea: made.jdArea,
    slug: made.slug,
    title: made.title,
    parentId: null,
    bodyMd: made.bodyMd,
    frontmatter: made.frontmatter,
  };
  const request = {
    traceId: crypto.randomUUID(),
    at: ON,
    instructions: kernelOn(db, { now: () => ON }).reads,
    writer: null,
  };
  return writePageAsAgent(db, actor, { ...page, expectedVersion: 1 }, request);
}

async function made(
  db: Database,
  actor: Principal,
  subject: Subject,
  entries: readonly Entry[] = [],
) {
  const outcome = await create(db, actor, subject, entries);
  if (!outcome.ok) throw new Error(outcome.reason);
  return outcome.page.id;
}

async function subjectMustBeAWritableRecordInTheLedgersArea(db: Database): Promise<void> {
  const person = await editor(db);
  await seedRecords(db);
  const refusedSubjects: readonly Subject[] = [
    onItem(crypto.randomUUID()),
    onItem(ID.hiddenItem),
    onItem(ID.secondItem),
    { item: null, page: crypto.randomUUID() },
    { item: null, page: ID.secondPage },
    { item: ID.item, page: ID.secondPage },
  ];
  for (const subject of refusedSubjects) {
    expect(await create(db, person, subject)).toMatchObject({
      ok: false,
      reason: 'ledger_subject_not_found',
    });
  }
  expect(await create(db, person, { item: null, page: ID.page })).toMatchObject({ ok: true });
  const pageId = await made(db, person, onItem(ID.item));
  const moved = { pageId, subject: onItem(ID.hiddenItem), entries: [] };
  expect(await save(db, agentOf(person), moved)).toMatchObject({
    ok: false,
    reason: 'ledger_subject_not_found',
  });
}

async function anUnreadableCompetitorIsNotNamed(db: Database): Promise<void> {
  const person = await editor(db);
  await seedRecords(db);
  const hiddenLedger = crypto.randomUUID();
  await seedPage(db, {
    id: hiddenLedger,
    type: 'evidence_ledger',
    status: 'draft',
    jdArea: HIDDEN,
    bodyMd: '',
    slug: 'hidden-ledger',
    title: 'Hidden ledger',
    frontmatter: { subject: onItem(ID.item), entries: [] },
  });
  const outcome = await create(db, person, onItem(ID.item));
  expect(outcome).toEqual({ ok: false, reason: 'ledger_subject_taken', detail: {} });
  expect(JSON.stringify(outcome)).not.toContain(hiddenLedger);
}

async function theSubjectIsFixedOnceAnEntryIsConfirmed(db: Database): Promise<void> {
  const person = await editor(db);
  await seedRecords(db);
  const open = await made(db, person, onItem(ID.item), [
    { id: 'when', label: 'unknown', source: 'requester' },
  ]);
  const unconfirmed = { pageId: open, subject: onItem(ID.sibling), entries: [] };
  expect(await save(db, agentOf(person), unconfirmed)).toMatchObject({ ok: true });
  const said = { id: 'audience', label: 'confirmed', source: 'requester' };
  const entries = [{ ...said, confirmed_by: person.identity }];
  const pageId = await made(db, person, onItem(ID.item), entries);
  const moved = { pageId, subject: onItem(ID.spare), entries };
  for (const actor of [agentOf(person), person]) {
    expect(await save(db, actor, moved)).toMatchObject({
      ok: false,
      reason: 'ledger_subject_fixed',
    });
  }
  expect(await save(db, agentOf(person), { ...moved, subject: onItem(ID.item) })).toMatchObject({
    ok: true,
  });
}

async function anItemCitationNeedsAnItem(db: Database): Promise<void> {
  const person = await editor(db);
  await seedRecords(db);
  const entries = [
    { id: 'facts', label: 'observed', source: `page:${ID.page}` },
    { id: 'task', label: 'observed', source: `item:${ID.page}` },
  ];
  expect(await create(db, person, onItem(ID.item), entries)).toMatchObject({
    ok: false,
    reason: 'ledger_source_not_found',
    detail: { entries: ['task'] },
  });
}

describe.skipIf(!testServer)(
  'PE-19 an evidence ledger is bound to a record its writer may use',
  () => {
    it('PE-19 refuses a subject that is missing, unwritable or outside the ledger area, on create and save', () =>
      withAppDatabase(subjectMustBeAWritableRecordInTheLedgersArea));

    it('PE-19 names a competing ledger only to a writer who may read it', () =>
      withAppDatabase(anUnreadableCompetitorIsNotNamed));

    it('PE-19 refuses changing the subject of a ledger once any entry is confirmed', () =>
      withAppDatabase(theSubjectIsFixedOnceAnEntryIsConfirmed));

    it('PE-19 refuses an item citation that only a page with the same id would satisfy', () =>
      withAppDatabase(anItemCitationNeedsAnItem));
  },
);

type Connections = { readonly one: Database; readonly two: Database; readonly observer: Database };

async function withConnections(work: (connections: Connections) => Promise<void>): Promise<void> {
  const database = await createMigratedDatabase(testServer ?? '');
  const connections: Connections = {
    one: createClient(database.connectionString),
    two: createClient(database.connectionString),
    observer: createClient(database.connectionString),
  };
  try {
    await work(connections);
  } finally {
    await Promise.all(Object.values(connections).map((db) => db.$client.end()));
    await database.drop();
  }
}

async function waitForWaiter(observer: Database): Promise<boolean> {
  for (let waited = 0; waited < 2_000; waited += 20) {
    if ((await lockWaiters(observer)) > 0) return true;
    await pause(20);
  }
  return false;
}

async function liveLedgersFor(db: Database, item: string): Promise<number> {
  const rows = await db
    .select({ id: pages.id })
    .from(pages)
    .where(
      and(
        eq(pages.type, 'evidence_ledger'),
        ne(pages.status, 'retired'),
        sql`${pages.frontmatter} -> 'subject' ->> 'item' = ${item}`,
      ),
    );
  return rows.length;
}

async function concurrentCreatesKeepOneLedger({ one, two, observer }: Connections): Promise<void> {
  const person = await editor(observer);
  await seedRecords(observer);
  let release = (): void => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let written = (): void => undefined;
  const wrote = new Promise<void>((resolve) => {
    written = resolve;
  });
  const first = ledgerCommand(crypto.randomUUID(), onItem(ID.item), []);
  const holding = one.transaction(async (tx) => {
    const { type, jdArea, slug, title, bodyMd, frontmatter, status } = first;
    await seedPage(tx, {
      id: first.pageId,
      type,
      jdArea,
      slug,
      title,
      bodyMd,
      frontmatter,
      status,
    });
    written();
    await gate;
  });
  await wrote;
  const racing = create(two, person, onItem(ID.item));
  const blocked = await waitForWaiter(observer);
  release();
  await holding;
  expect(await racing).toMatchObject({ ok: false, reason: 'ledger_subject_taken' });
  expect(blocked).toBe(true);
  expect(await liveLedgersFor(observer, ID.item)).toBe(1);
}

describe.skipIf(!testServer)('PE-19 one live ledger per item, held by the database', () => {
  it('PE-19 refuses the second of two concurrent ledgers for one item ledger_subject_taken', () =>
    withConnections(concurrentCreatesKeepOneLedger));
});
