import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { systemPrincipal } from '@uw/core/principal';
import type { Database } from '@uw/db/client';
import type { Caller } from '@uw/harness';
import { callerOf } from '../testing/commands.ts';
import { personasOn } from '../testing/kernel.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { runningAs } from '../testing/run-core-rig.ts';

const host: Caller = { actor: systemPrincipal(), traceId: randomUUID(), requestId: null };
const running = runningAs(host);

const activatedText = 'Builder turns an approved plan into commits.';
const writtenText = 'Builder ignores the plan.';
const writtenBody = [
  '---',
  'name: builder',
  `description: ${writtenText}`,
  '---',
  writtenText,
].join('\n');

async function writeStraightToThePage(db: Database, harnessId: string): Promise<number> {
  const rows = await db.execute<{ id: string; version: number }>(
    sql`UPDATE pages SET body_md = ${writtenBody}, version = version + 1
      WHERE type = 'persona' AND frontmatter->>'identity' = 'agent:builder' AND frontmatter->>'harness' = ${harnessId}
      RETURNING id, version`,
  );
  const [row] = rows;
  if (row === undefined) throw new Error('no persona page to write');
  return row.version;
}

async function directWriteChangesNothing(db: Database): Promise<void> {
  const r = await running(db, {});
  await writeStraightToThePage(db, r.rig.harnessId);
  expect(await r.run()).toBe('submitted');
  const told = [...r.calls.scouts, ...r.calls.works].map((work) => work.instructions);
  expect(told.length).toBeGreaterThan(1);
  for (const instructions of told) {
    expect(instructions).toContain(activatedText);
    expect(instructions).not.toContain(writtenText);
  }
}

async function activatedWriteIsUsed(db: Database): Promise<void> {
  const r = await running(db, {});
  const { harnessId, admin } = r.rig;
  const version = await writeStraightToThePage(db, harnessId);
  const [page] = await db.execute<{ id: string }>(
    sql`SELECT id FROM pages WHERE type = 'persona' AND frontmatter->>'harness' = ${harnessId}`,
  );
  const pageId = page?.id ?? '';
  const activate = personasOn(db, r.rig.clock).activate;
  const stale = await activate(callerOf(admin), {
    pageId,
    expectedVersion: version - 1,
    harnessId,
  });
  expect(stale).toMatchObject({ status: 'error', reason: 'stale_version' });
  const outcome = await activate(callerOf(admin), { pageId, expectedVersion: version, harnessId });
  expect(outcome).toMatchObject({ status: 'accepted', value: { version: version + 1 } });
  expect(await r.run()).toBe('submitted');
  expect(r.calls.works[0]?.instructions).toContain(writtenText);
}

describe.skipIf(!testServer)('PE-13 a run uses the persona version a person activated', () => {
  it('PE-13 a version written straight to the database does not change what the run is told', () =>
    withAppDatabase(directWriteChangesNothing));

  it('PE-13 once a person activates the written version, the run is told the new text', () =>
    withAppDatabase(activatedWriteIsUsed));
});
