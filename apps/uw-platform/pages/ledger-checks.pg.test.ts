import { describe, expect, it } from 'vitest';
import { principalSchema, type Principal } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { seedGrant, seedHarness, seedItem, seedPage, seedPerson } from '@uw/db/test-seed';
import { kernelOn, personOn } from '../testing/kernel.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { writePageAsAgent } from './agent-write.ts';
import { createPage, updatePage } from './store.ts';

const EDITOR = { id: '00000000-0000-4000-8000-000000003e01', email: 'intake@unfoldingword.org' };
const OTHER = 'human:00000000-0000-4000-8000-000000003e09';
const AREA = '80-89';
const HIDDEN_AREA = '10-19';
const ON = new Date('2026-12-01T12:00:00.000Z');
const ID = {
  readable: '00000000-0000-4000-8000-000000003e11',
  hidden: '00000000-0000-4000-8000-000000003e12',
  retired: '00000000-0000-4000-8000-000000003e13',
  harness: '00000000-0000-4000-8000-000000003e21',
  hiddenHarness: '00000000-0000-4000-8000-000000003e22',
  item: '00000000-0000-4000-8000-000000003e31',
  hiddenItem: '00000000-0000-4000-8000-000000003e32',
};

type Entry = { readonly id: string; readonly label: string; readonly source: string };
type Confirmed = Entry & { readonly confirmed_by?: string | null; readonly statement?: string };

function entryOf(entry: Confirmed) {
  return {
    statement: `Statement ${entry.id}`,
    confirmed_by: null,
    as_of: '2026-12-01',
    ...entry,
  };
}

async function editor(db: Database): Promise<Principal> {
  await seedPerson(db, EDITOR);
  await seedGrant(db, {
    id: '00000000-0000-4000-8000-000000003e02',
    personId: EDITOR.id,
    role: 'editor',
    scopeKind: 'jd_area',
    scopeArea: AREA,
    grantedAt: new Date('2026-01-01T00:00:00.000Z'),
    expiresAt: null,
  });
  return personOn(db, EDITOR.id, EDITOR.email, ON);
}

function agentOf(person: Principal): Principal {
  return principalSchema.parse({ ...person, identity: 'agent:intake', kind: 'agent', email: null });
}

async function seedRecords(db: Database): Promise<void> {
  const knowledge = (id: string, jdArea: string, status: 'active' | 'retired') =>
    seedPage(db, {
      id,
      type: 'knowledge',
      status,
      jdArea,
      bodyMd: 'Facts.',
      slug: `facts-${id.slice(-4)}`,
      title: `Facts ${id.slice(-4)}`,
      frontmatter: { jd_category: jdArea.slice(0, 2) },
    });
  await knowledge(ID.readable, AREA, 'active');
  await knowledge(ID.hidden, HIDDEN_AREA, 'active');
  await knowledge(ID.retired, AREA, 'retired');
  await seedHarness(db, { id: ID.harness, key: 'intake', jdArea: AREA });
  await seedHarness(db, { id: ID.hiddenHarness, key: 'hidden', jdArea: HIDDEN_AREA });
  const stageId = crypto.randomUUID();
  await seedItem(db, { id: ID.item, harnessId: ID.harness, stageId });
  const hiddenStage = crypto.randomUUID();
  await seedItem(db, { id: ID.hiddenItem, harnessId: ID.hiddenHarness, stageId: hiddenStage });
}

function ledgerCommand(pageId: string, item: string, entries: readonly Confirmed[]) {
  return {
    command: 'create_page' as const,
    requestId: crypto.randomUUID(),
    pageId,
    jdArea: AREA,
    slug: `ledger-${pageId.slice(0, 8)}`,
    title: 'Ledger: a new product page',
    parentId: null,
    bodyMd: '',
    frontmatter: { subject: { item, page: null }, entries: entries.map(entryOf) },
    status: 'draft' as const,
    type: 'evidence_ledger' as const,
  };
}

const create = (db: Database, actor: Principal, entries: readonly Confirmed[], item = ID.item) =>
  createPage(db, actor, ledgerCommand(crypto.randomUUID(), item, entries), crypto.randomUUID(), ON);

function agentSave(db: Database, agent: Principal, pageId: string, entries: readonly Confirmed[]) {
  const made = ledgerCommand(pageId, ID.item, entries);
  const input = {
    pageId,
    type: made.type,
    jdArea: made.jdArea,
    slug: made.slug,
    title: made.title,
    parentId: null,
    bodyMd: made.bodyMd,
    frontmatter: made.frontmatter,
    expectedVersion: 1,
  };
  const request = {
    traceId: crypto.randomUUID(),
    at: ON,
    instructions: kernelOn(db, { now: () => ON }).reads,
    writer: null,
  };
  return writePageAsAgent(db, agent, input, request);
}

async function observedCitesAReadableRecord(db: Database): Promise<void> {
  const person = await editor(db);
  await seedRecords(db);
  const cited = [
    { id: 'page', label: 'observed', source: `page:${ID.readable}` },
    { id: 'item', label: 'observed', source: `item:${ID.item}` },
    { id: 'guess', label: 'inferred', source: `page:${crypto.randomUUID()}` },
  ];
  expect(await create(db, person, cited)).toMatchObject({ ok: true });
  const unreadable = [
    `page:${ID.hidden}`,
    `page:${ID.retired}`,
    `page:${crypto.randomUUID()}`,
    `item:${ID.hiddenItem}`,
    `item:${crypto.randomUUID()}`,
    'requester',
  ];
  for (const source of unreadable) {
    const entries = [{ id: 'seen', label: 'observed', source }];
    expect(await create(db, person, entries, crypto.randomUUID())).toMatchObject({
      ok: false,
      reason: 'ledger_source_not_found',
      detail: { entries: ['seen'] },
    });
  }
}

async function onlyAPersonConfirms(db: Database): Promise<void> {
  const person = await editor(db);
  await seedRecords(db);
  const unnamed = [{ id: 'audience', label: 'confirmed', source: 'requester' }];
  expect(await create(db, person, unnamed)).toMatchObject({
    ok: false,
    reason: 'ledger_confirmer_missing',
    detail: { entries: ['audience'] },
  });
  const onBehalf = [{ ...unnamed[0]!, confirmed_by: OTHER }];
  expect(await create(db, person, onBehalf)).toMatchObject({
    ok: false,
    reason: 'ledger_confirmation_not_permitted',
    detail: { entries: ['audience'] },
  });
  const agent = agentOf(person);
  const byAgent = [{ ...unnamed[0]!, confirmed_by: person.identity }];
  expect(await create(db, agent, byAgent)).toMatchObject({
    ok: false,
    reason: 'ledger_confirmation_not_permitted',
  });
  const made = await create(db, person, byAgent);
  if (!made.ok) throw new Error(made.reason);
  const kept = [...byAgent, { id: 'deadline', label: 'unknown', source: 'requester' }];
  expect(await agentSave(db, agent, made.page.id, kept)).toMatchObject({ ok: true });
}

async function anAgentCannotRewordAConfirmation(db: Database): Promise<void> {
  const person = await editor(db);
  await seedRecords(db);
  const confirmed = [
    { id: 'audience', label: 'confirmed', source: 'requester', confirmed_by: person.identity },
  ];
  const made = await create(db, person, confirmed);
  if (!made.ok) throw new Error(made.reason);
  const reworded = [{ ...confirmed[0]!, statement: 'The page is for donors' }];
  expect(await agentSave(db, agentOf(person), made.page.id, reworded)).toMatchObject({
    ok: false,
    reason: 'ledger_confirmation_not_permitted',
    detail: { entries: ['audience'] },
  });
}

async function oneLedgerPerItem(db: Database): Promise<void> {
  const person = await editor(db);
  await seedRecords(db);
  const first = await create(db, person, []);
  if (!first.ok) throw new Error(first.reason);
  expect(await create(db, person, [])).toMatchObject({
    ok: false,
    reason: 'ledger_subject_taken',
    detail: { pageId: first.page.id },
  });
  const resaved = await updatePage(
    db,
    person,
    {
      command: 'update_page',
      requestId: crypto.randomUUID(),
      pageId: first.page.id,
      slug: first.page.slug,
      title: first.page.title,
      parentId: null,
      frontmatter: first.page.frontmatter,
      bodyMd: 'Interview notes.',
      status: 'draft',
      expectedVersion: first.page.version,
    },
    crypto.randomUUID(),
    ON,
  );
  expect(resaved).toMatchObject({ ok: true });
}

describe.skipIf(!testServer)('PE-19 integrity checks on every save of an evidence ledger', () => {
  it('PE-19 refuses an observed entry whose source is not a record the writer can read', () =>
    withAppDatabase(observedCitesAReadableRecord));

  it('PE-19 refuses a confirmed entry without a confirmer, or confirmed by anyone but the person saving', () =>
    withAppDatabase(onlyAPersonConfirms));

  it('PE-19 refuses an agent changing an entry a person confirmed', () =>
    withAppDatabase(anAgentCannotRewordAConfirmation));

  it('PE-19 keeps one live ledger for each item', () => withAppDatabase(oneLedgerPerItem));
});
