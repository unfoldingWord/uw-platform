import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { systemPrincipal } from '@uw/core/principal';
import type { Database } from '@uw/db/client';
import { seedGrant, seedPerson } from '@uw/db/test-seed';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { deactivateSuspended } from './workspace-suspension.ts';

const at = new Date('2026-11-29T10:41:00.000Z');
const ANA = '00000000-0000-4000-8000-0000000f1001';
const BOAZ = '00000000-0000-4000-8000-0000000f1002';
const ADMIN = '00000000-0000-4000-8000-0000000f1003';
const SECOND_ADMIN = '00000000-0000-4000-8000-0000000f1004';

type Audit = { actor: string; action: string; person_id: string; before: string; after: string };

async function auditOf(db: Database): Promise<Audit[]> {
  const rows = await db.execute<Audit>(
    sql`SELECT actor, action, person_id, before, after FROM person_audit ORDER BY at, id`,
  );
  return [...rows];
}

async function statusOf(db: Database, personId: string): Promise<string | undefined> {
  const rows = await db.execute<{ status: string }>(
    sql`SELECT status FROM people WHERE id = ${personId}`,
  );
  return rows[0]?.status;
}

async function orgAdmin(db: Database, id: string, email: string): Promise<void> {
  await seedPerson(db, { id, email });
  await seedGrant(db, {
    id: randomUUID(),
    personId: id,
    role: 'admin',
    scopeKind: 'org',
    scopeArea: null,
    grantedAt: new Date('2026-01-01T00:00:00.000Z'),
    expiresAt: null,
  });
}

const stamp = () => ({ actor: systemPrincipal(), traceId: randomUUID(), at });

describe.skipIf(!testServer)('PA-20 a person suspended in Workspace is deactivated', () => {
  it('moves an active person to disabled, audited as the platform with its own action', () =>
    withAppDatabase(async (db) => {
      await seedPerson(db, { id: ANA, email: 'ana@unfoldingword.org' });
      expect(await deactivateSuspended(db, ANA, stamp())).toBe('deactivated');
      expect(await statusOf(db, ANA)).toBe('disabled');
      expect(await auditOf(db)).toEqual([
        {
          actor: 'agent:system',
          action: 'workspace_suspended',
          person_id: ANA,
          before: 'active',
          after: 'disabled',
        },
      ]);
    }));

  it('leaves a person who is not active as they are', () =>
    withAppDatabase(async (db) => {
      await seedPerson(db, { id: BOAZ, email: 'boaz@unfoldingword.org', status: 'pending' });
      expect(await deactivateSuspended(db, BOAZ, stamp())).toBe('not_active');
      expect(await deactivateSuspended(db, randomUUID(), stamp())).toBe('not_active');
      expect(await statusOf(db, BOAZ)).toBe('pending');
      expect(await auditOf(db)).toEqual([]);
    }));

  it('never deactivates the last active org admin, and deactivates one while another remains', () =>
    withAppDatabase(async (db) => {
      await orgAdmin(db, ADMIN, 'admin@unfoldingword.org');
      await db.execute(sql`UPDATE people SET status = 'disabled' WHERE id <> ${ADMIN}`);
      expect(await deactivateSuspended(db, ADMIN, stamp())).toBe('last_org_admin');
      expect(await statusOf(db, ADMIN)).toBe('active');
      await orgAdmin(db, SECOND_ADMIN, 'second.admin@unfoldingword.org');
      expect(await deactivateSuspended(db, ADMIN, stamp())).toBe('deactivated');
      expect(await deactivateSuspended(db, SECOND_ADMIN, stamp())).toBe('last_org_admin');
      expect(await statusOf(db, SECOND_ADMIN)).toBe('active');
    }));

  it('refuses a platform actor on any other action and a person on the suspension action', () =>
    withAppDatabase(async (db) => {
      await seedPerson(db, { id: ANA, email: 'ana@unfoldingword.org' });
      const row = (actor: string, action: string) =>
        db.execute(sql`INSERT INTO person_audit (actor, at, action, person_id, before, after, trace_id)
          VALUES (${actor}, ${at}, ${action}, ${ANA}, 'active', 'disabled', ${randomUUID()})`);
      await expect(row('agent:system', 'deactivate')).rejects.toThrow();
      await expect(row(`human:${ADMIN}`, 'workspace_suspended')).rejects.toThrow();
      await expect(row('agent:assistant-provisioner', 'workspace_suspended')).rejects.toThrow();
    }));
});
