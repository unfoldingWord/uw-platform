import { sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AnyDatabase } from './any-database.ts';
import { closeEmbeddedTemplate } from './embedded.ts';
import { pgConstraint, pgErrorCode } from './errors.ts';
import { declarationOf } from './declarations.ts';
import { replicaHoldAudit, replicaHolds } from './schema.ts';
import { seedPerson } from './test-seed.ts';
import { databaseTargets, type DatabaseTarget, type OpenedDatabase } from './test-targets.ts';

afterAll(closeEmbeddedTemplate);

const person = '00000000-0000-4000-8000-0000000002e1';
const replica = '00000000-0000-4000-8000-0000000002e2';
const admin = 'human:00000000-0000-4000-8000-0000000002e3';
const at = '2026-12-08T09:00:00.000Z';
const id = (n: number) => `00000000-0000-4000-8000-0000000002${n.toString().padStart(2, '0')}`;

type Hold = {
  readonly id: string;
  readonly area?: string;
  readonly reason?: string;
  readonly status?: string;
  readonly decidedBy?: string | null;
  readonly decidedAt?: string | null;
  readonly expiresAt?: string | null;
  readonly revokedAt?: string | null;
  readonly revokedBy?: string | null;
};

function holdInsert(hold: Hold): SQL {
  return sql`INSERT INTO replica_holds
      (id, replica_id, person_id, jd_area, reason, status, requested_at,
       decided_by, decided_at, expires_at, revoked_at, revoked_by)
    VALUES (${hold.id}, ${replica}, ${person}, ${hold.area ?? '60-69'}, ${hold.reason ?? 'Field trip'},
      ${hold.status ?? 'requested'}, ${at}::timestamptz, ${hold.decidedBy ?? null},
      ${hold.decidedAt ?? null}::timestamptz, ${hold.expiresAt ?? null}::timestamptz,
      ${hold.revokedAt ?? null}::timestamptz, ${hold.revokedBy ?? null})`;
}

const granted = (n: number, expiresAt: string): Hold => ({
  id: id(n),
  status: 'granted',
  decidedBy: admin,
  decidedAt: at,
  expiresAt,
});

async function refusal(work: PromiseLike<unknown>) {
  try {
    await work;
  } catch (error) {
    return { code: pgErrorCode(error), constraint: pgConstraint(error) };
  }
  throw new Error('expected the database to refuse');
}

async function refusedCode(work: PromiseLike<unknown>): Promise<string | null> {
  try {
    await work;
  } catch (error) {
    return pgErrorCode(error) ?? null;
  }
  throw new Error('expected the database to refuse');
}

function openDatabase(target: DatabaseTarget): () => AnyDatabase {
  let opened: OpenedDatabase | undefined;
  beforeAll(async () => {
    opened = await target.open();
    await seedPerson(opened.db, { id: person, email: 'hold@example.org' });
    await opened.db.execute(sql`INSERT INTO replicas (id, person_id, platform, label)
      VALUES (${replica}, ${person}, 'desktop', 'Desktop on ana-mac')`);
  }, 60_000);
  afterAll(() => opened?.close());
  return () => {
    if (!opened) throw new Error('the database did not open');
    return opened.db;
  };
}

function holdRules(db: () => AnyDatabase): void {
  it('keeps a request and a grant that ends within 90 days', async () => {
    await db().execute(holdInsert({ id: id(1) }));
    await db().execute(holdInsert({ ...granted(2, '2027-03-08T09:00:00.000Z'), area: '70-79' }));
  });

  it.each([
    ['an area that is not sensitive', { id: id(3), area: '10-19' }, 'replica_holds_area_sensitive'],
    ['a blank reason', { id: id(4), reason: ' ' }, 'replica_holds_reason_bounded'],
    ['an unknown status', { id: id(5), status: 'kept' }, 'replica_holds_status_known'],
    ['a grant with no end', granted(6, ''), 'replica_holds_granted_ends'],
    ['a grant past 90 days', granted(7, '2027-03-09T09:00:00.000Z'), 'replica_holds_granted_ends'],
    ['a grant that ends before it begins', granted(8, at), 'replica_holds_granted_ends'],
    ['a half-set decision', { id: id(9), decidedBy: admin }, 'replica_holds_decided_together'],
    [
      'a revoke with no revoker',
      { id: id(10), status: 'revoked', revokedAt: at },
      'replica_holds_revoked_together',
    ],
  ])('refuses %s', async (_label, hold, constraint) => {
    const values = hold.expiresAt === '' ? { ...hold, expiresAt: null } : hold;
    expect(await refusal(db().execute(holdInsert(values)))).toEqual({ code: '23514', constraint });
  });

  it('keeps one open hold per replica and area', async () => {
    expect(await refusal(db().execute(holdInsert({ id: id(11) })))).toEqual({
      code: '23505',
      constraint: 'replica_holds_one_open',
    });
  });
}

function auditRules(db: () => AnyDatabase): void {
  it('keeps an audit row and refuses to change or delete it', async () => {
    await db().execute(sql`INSERT INTO replica_hold_audit
        (actor, action, hold_id, replica_id, person_id, jd_area, rows)
      VALUES (${admin}, 'serve', ${id(1)}, ${replica}, ${person}, '60-69', 4)`);
    const update = sql`UPDATE replica_hold_audit SET rows = 0`;
    expect(await refusedCode(db().execute(update))).toBe('P0001');
    expect(await refusedCode(db().execute(sql`DELETE FROM replica_hold_audit`))).toBe('P0001');
  });

  it('refuses an unknown action', async () => {
    const insert = sql`INSERT INTO replica_hold_audit
        (actor, action, hold_id, replica_id, person_id, jd_area)
      VALUES (${admin}, 'peek', ${id(1)}, ${replica}, ${person}, '60-69')`;
    expect(await refusal(db().execute(insert))).toEqual({
      code: '23514',
      constraint: 'replica_hold_audit_action_known',
    });
  });
}

describe('sensitive hold tables are restricted and never offline', () => {
  it('declares both tables restricted and never', () => {
    for (const table of [replicaHolds, replicaHoldAudit]) {
      expect(declarationOf(table)).toEqual({
        classification: 'restricted',
        offlineEligibility: 'never',
      });
    }
  });
});

describe.each(databaseTargets.map((target) => [target.name, target] as const))(
  'on the %s database',
  (_name, target) => {
    const db = openDatabase(target);
    describe('replica holds', () => holdRules(db));
    describe('the replica hold audit', () => auditRules(db));
  },
);
