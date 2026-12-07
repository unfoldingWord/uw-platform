import { beforeAll, describe, expect, it } from 'vitest';
import { healthReportSchema, type HealthIndicator } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { seedGrant, seedHarness, seedPage, seedPerson } from '@uw/db/test-seed';
import type { Clock } from '@uw/harness';
import { createApp } from '../app.tsx';
import { platformKernel } from '../kernel.ts';
import {
  createAccessFixture,
  fixtureAccessEnv,
  type AccessFixture,
} from '../testing/access-keys.ts';
import { personOn } from '../testing/kernel.ts';
import { callTool, httpClient } from '../testing/mcp.ts';
import { postgresDeps, testServer, withAppDatabase } from '../testing/postgres.ts';

const at = new Date('2026-10-15T12:00:00.000Z');
const clock: Clock = { now: () => at };
const HARNESS = '00000000-0000-4000-8000-000000005701';
const EDITOR = {
  id: '00000000-0000-4000-8000-000000005711',
  email: 'memory-plane@unfoldingword.org',
};
const ID = (n: number) => `00000000-0000-4000-8000-0000000057a${n}`;

let fixture: AccessFixture;

beforeAll(async () => {
  fixture = await createAccessFixture();
});

type Seed = readonly [string, string, 'active' | 'retired', readonly string[], boolean];

const seeds: readonly Seed[] = [
  ['Older rule', '80-89', 'active', [], false],
  ['Newer rule', '80-89', 'active', [ID(0)], true],
  ['Retired rule', '80-89', 'retired', [], false],
  ['Settled rule', '80-89', 'active', [ID(2)], true],
  ['Older elsewhere', '20-29', 'active', [], false],
  ['Newer elsewhere', '20-29', 'active', [ID(4)], true],
];

async function seedWorld(db: Database): Promise<void> {
  await seedPerson(db, EDITOR);
  await seedGrant(db, {
    id: '00000000-0000-4000-8000-000000005712',
    personId: EDITOR.id,
    role: 'editor',
    scopeKind: 'jd_area',
    scopeArea: '80-89',
    grantedAt: new Date('2026-01-01T00:00:00.000Z'),
    expiresAt: null,
  });
  await seedHarness(db, { id: HARNESS, key: 'software', jdArea: '80-89' });
  for (const [n, [title, jdArea, status, supersedes, contradicts]] of seeds.entries()) {
    await seedPage(db, {
      id: ID(n),
      type: 'learning',
      status,
      jdArea,
      slug: `contradiction-${n}`,
      title,
      bodyMd: 'What we found.',
      frontmatter: {
        confidence: 'observed',
        as_of: `2026-09-0${n + 1}`,
        supersedes: [...supersedes],
        review_by: null,
        contradicts,
      },
    });
  }
}

function named(indicators: readonly HealthIndicator[], name: string): HealthIndicator | undefined {
  return indicators.find((indicator) => indicator.name === name);
}

async function countedOnBothHosts(db: Database): Promise<void> {
  await seedWorld(db);
  const app = createApp(postgresDeps(db, fixture, undefined, clock));
  const token = await fixture.sign({ email: EDITOR.email });
  const response = await app.request(
    '/health',
    { headers: { 'cf-access-jwt-assertion': token } },
    fixtureAccessEnv,
  );
  const screen = named(
    healthReportSchema.parse(await response.json()).indicators,
    'contradictions',
  );
  expect(screen).toEqual({
    name: 'contradictions',
    status: 'amber',
    detail: '2 contradict a learning that is not retired',
  });
  const laptop = await httpClient(app, {
    'cf-access-jwt-assertion': await fixture.signForMcp({ email: EDITOR.email }),
    'x-uw-device': 'laptop',
  });
  try {
    const { body } = await callTool(laptop, 'get_health', { harnessId: HARNESS });
    expect(named(healthReportSchema.parse(body).indicators, 'contradictions')).toEqual(screen);
  } finally {
    await laptop.close();
  }
}

async function drillThroughReadable(db: Database): Promise<void> {
  await seedWorld(db);
  const handle = { db, ping: async () => undefined, release: async () => undefined };
  const actor = await personOn(db, EDITOR.id, EDITOR.email, at);
  const caller = { actor, traceId: crypto.randomUUID(), requestId: null };
  const rows = await platformKernel(handle, clock).views.planeList(caller, 'contradictions', {
    at,
  });
  expect(rows.map((row) => row.cells)).toEqual([
    { title: 'Newer rule', confidence: 'observed', 'as of': '2026-09-02' },
  ]);
}

describe.skipIf(!testServer)('contradicted learnings on Health', () => {
  it('PE-8 the contradictions indicator counts live learnings whose superseded learning is not retired, on /health and get_health', () =>
    withAppDatabase(countedOnBothHosts));
  it('PE-8 the contradictions drill-through lists only learnings the caller may read', () =>
    withAppDatabase(drillThroughReadable));
});
