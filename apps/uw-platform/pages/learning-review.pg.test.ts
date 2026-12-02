import { sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { principalSchema, type Principal } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { createDrizzleStore } from '@uw/db/store';
import { seedGrant, seedPage, seedPerson } from '@uw/db/test-seed';
import type { Clock } from '@uw/harness';
import { createApp } from '../app.tsx';
import { platformKernel } from '../kernel.ts';
import {
  createAccessFixture,
  fixtureAccessEnv,
  type AccessFixture,
} from '../testing/access-keys.ts';
import { personOn } from '../testing/kernel.ts';
import { postgresDeps, testServer, withAppDatabase } from '../testing/postgres.ts';
import { learningLinks } from './learning-links.ts';
import { reviewLearning, staleLearning } from './learning-review.ts';
import { readPage } from './store.ts';

const at = new Date('2026-12-01T12:00:00.000Z');
const clock: Clock = { now: () => at };
const AREA = '80-89';
const EDITOR = {
  id: '00000000-0000-4000-8000-000000005c01',
  email: 'still-holds@unfoldingword.org',
};
const VIEWER = {
  id: '00000000-0000-4000-8000-000000005c02',
  email: 'reads-only@unfoldingword.org',
};
const stale = {
  confidence: 'inferred',
  as_of: '2026-06-01',
  supersedes: [],
  review_by: '2026-09-01',
  contradicts: false,
};

let fixture: AccessFixture;

beforeAll(async () => {
  fixture = await createAccessFixture();
});

type Verdict = 'reconfirm_learning' | 'retire_learning';

async function personWith(db: Database, who: typeof EDITOR, role: 'editor' | 'viewer') {
  await seedPerson(db, who);
  await seedGrant(db, {
    id: crypto.randomUUID(),
    personId: who.id,
    role,
    scopeKind: 'jd_area',
    scopeArea: AREA,
    grantedAt: new Date('2026-01-01T00:00:00.000Z'),
    expiresAt: null,
  });
  return personOn(db, who.id, who.email, at);
}

async function seeded(
  db: Database,
  change: {
    type?: 'learning' | 'skill';
    status?: 'active' | 'suggested';
    frontmatter?: Readonly<Record<string, unknown>>;
  },
): Promise<string> {
  const id = crypto.randomUUID();
  await seedPage(db, {
    id,
    type: change.type ?? 'learning',
    status: change.status ?? 'active',
    jdArea: AREA,
    slug: `review-${id.slice(0, 8)}`,
    title: 'Small queues move faster',
    bodyMd: 'What we found.',
    frontmatter: change.frontmatter ?? stale,
  });
  return id;
}

function review(db: Database, actor: Principal, verdict: Verdict, pageId: string, version = 1) {
  const command = {
    command: verdict,
    requestId: crypto.randomUUID(),
    pageId,
    expectedVersion: version,
  };
  return reviewLearning(db, actor, command, crypto.randomUUID(), at);
}

async function stored(db: Database, pageId: string) {
  const [row] = await db.execute<{ status: string; version: number; frontmatter: object }>(
    sql`SELECT status, version, frontmatter FROM pages WHERE id = ${pageId}`,
  );
  const versions = await db.execute<{ edit_source: string }>(
    sql`SELECT edit_source FROM page_versions WHERE page_id = ${pageId} ORDER BY version`,
  );
  return { ...row, editSources: versions.map((version) => version.edit_source) };
}

async function overHttp(db: Database, verdict: Verdict, pageId: string): Promise<number> {
  const token = await fixture.sign({ email: EDITOR.email });
  const response = await createApp(postgresDeps(db, fixture, undefined, clock)).request(
    `/api/pages/commands/${verdict}`,
    {
      method: 'POST',
      headers: { 'cf-access-jwt-assertion': token, 'content-type': 'application/json' },
      body: JSON.stringify({
        command: verdict,
        requestId: crypto.randomUUID(),
        pageId,
        expectedVersion: 1,
      }),
    },
    fixtureAccessEnv,
  );
  return response.status;
}

async function stillHolds(db: Database): Promise<void> {
  const person = await personWith(db, EDITOR, 'editor');
  const learning = await seeded(db, {});
  expect(await review(db, person, 'reconfirm_learning', learning)).toMatchObject({
    ok: true,
    page: { id: learning, status: 'active', version: 2 },
  });
  expect(await stored(db, learning)).toMatchObject({
    status: 'active',
    version: 2,
    frontmatter: { confidence: 'confirmed', as_of: '2026-12-01', review_by: '2027-03-01' },
    editSources: [`human:${EDITOR.id}`],
  });
  const other = await seeded(db, {});
  expect(await overHttp(db, 'reconfirm_learning', other)).toBe(200);
  expect(await stored(db, other)).toMatchObject({ frontmatter: { confidence: 'confirmed' } });
}

async function staleIn(db: Database, today: string): Promise<readonly string[]> {
  const store = createDrizzleStore(db);
  const stale = await store.transaction((tx) => tx.pages.read.staleLearnings(today, 5000));
  return stale.map((page) => page.id);
}

async function reconfirmedComesDueAgain(db: Database): Promise<void> {
  const person = await personWith(db, EDITOR, 'editor');
  const learning = await seeded(db, {});
  expect(await staleIn(db, '2026-12-01')).toEqual([learning]);
  expect(await review(db, person, 'reconfirm_learning', learning)).toMatchObject({ ok: true });
  const page = await readPage(db, person, learning, at);
  if (page === null) throw new Error('the learning is gone');
  expect(staleLearning(page, at)).toBe(false);
  expect(await staleIn(db, '2027-03-01')).toEqual([]);
  expect(staleLearning(page, new Date('2027-03-02T12:00:00.000Z'))).toBe(true);
  expect(await staleIn(db, '2027-03-02')).toEqual([learning]);
}

async function retires(db: Database): Promise<void> {
  const person = await personWith(db, EDITOR, 'editor');
  const learning = await seeded(db, {});
  expect(await review(db, person, 'retire_learning', learning)).toMatchObject({
    ok: true,
    page: { status: 'retired', version: 2 },
  });
  expect(await stored(db, learning)).toMatchObject({
    status: 'retired',
    frontmatter: stale,
    editSources: [`human:${EDITOR.id}`],
  });
  const other = await seeded(db, {});
  expect(await overHttp(db, 'retire_learning', other)).toBe(200);
  expect(await stored(db, other)).toMatchObject({ status: 'retired' });
}

function agentOf(person: Principal): Principal {
  return principalSchema.parse({
    ...person,
    identity: `agent:${EDITOR.id}/laptop`,
    kind: 'agent',
    email: null,
  });
}

async function refusals(db: Database): Promise<void> {
  const person = await personWith(db, EDITOR, 'editor');
  const viewer = await personWith(db, VIEWER, 'viewer');
  const learning = await seeded(db, {});
  const suggested = await seeded(db, { status: 'suggested' });
  const skill = await seeded(db, {
    type: 'skill',
    frontmatter: { name: 'write-notes', description: 'Draft notes.' },
  });
  for (const verdict of ['reconfirm_learning', 'retire_learning'] as const) {
    expect(await review(db, agentOf(person), verdict, learning)).toMatchObject({
      ok: false,
      reason: 'not_permitted',
    });
    expect(await review(db, viewer, verdict, learning)).toMatchObject({
      ok: false,
      reason: 'not_permitted',
    });
    expect(await review(db, person, verdict, learning, 2)).toMatchObject({
      ok: false,
      reason: 'stale_version',
    });
    expect(await review(db, person, verdict, suggested)).toEqual({
      ok: false,
      reason: 'not_permitted',
      detail: { why: 'not_active' },
    });
    expect(await review(db, person, verdict, skill)).toEqual({
      ok: false,
      reason: 'malformed_command',
      detail: { why: 'not_a_learning' },
    });
  }
  expect(await stored(db, learning)).toMatchObject({
    status: 'active',
    version: 1,
    editSources: [],
  });
}

async function retiringClearsTheContradiction(db: Database): Promise<void> {
  const person = await personWith(db, EDITOR, 'editor');
  const older = await seeded(db, { frontmatter: { ...stale, confidence: 'observed' } });
  const newer = { ...stale, confidence: 'observed', supersedes: [older], contradicts: true };
  const newerId = await seeded(db, { frontmatter: newer });
  const handle = { db, ping: async () => undefined, release: async () => undefined };
  const caller = { actor: person, traceId: crypto.randomUUID(), requestId: null };
  const listed = () =>
    platformKernel(handle, clock).views.planeList(caller, 'contradictions', { at });
  const contradicted = async () => {
    const links = await learningLinks(
      db,
      person,
      { id: newerId, type: 'learning', frontmatter: newer },
      at,
    );
    return links?.type === 'learning' ? links.contradicted.map((page) => page.id) : null;
  };
  expect(await listed()).toHaveLength(1);
  expect(await contradicted()).toEqual([older]);
  expect(await review(db, person, 'retire_learning', older)).toMatchObject({ ok: true });
  expect(await listed()).toEqual([]);
  expect(await contradicted()).toEqual([]);
}

describe.skipIf(!testServer)('a person reviews a stale learning', () => {
  it('PE-17 a person says a learning still holds: confirmed, as of today, reviewed again in 90 days, a version naming them', () =>
    withAppDatabase(stillHolds));

  it('PE-17 a learning a person said still holds comes due again on its new review date', () =>
    withAppDatabase(reconfirmedComesDueAgain));

  it('PE-17 a person retires an active learning at the version they read', () =>
    withAppDatabase(retires));

  it('PE-17 an agent, a viewer, a stale version, an inactive learning and another page type are refused', () =>
    withAppDatabase(refusals));

  it('PE-8 retiring the superseded learning clears the contradiction', () =>
    withAppDatabase(retiringClearsTheContradiction));
});
