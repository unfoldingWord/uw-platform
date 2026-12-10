import { randomUUID } from 'node:crypto';
import { JSDOM } from 'jsdom';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '@uw/db/client';
import { replicaHolds, replicas } from '@uw/db/schema';
import { seedGrant, seedPerson, seedRevokedDefaultReading } from '@uw/db/test-seed';
import { createApp } from '../app.tsx';
import {
  createAccessFixture,
  fixtureAccessEnv,
  type AccessFixture,
} from '../testing/access-keys.ts';
import { postgresDeps, testServer, withAppDatabase } from '../testing/postgres.ts';
import { screenProblems } from '../testing/screen-checks.ts';
import { getHtml } from '../testing/views.ts';
import { accessPath } from './parts/paths.ts';

const ROWAN = 'rowan.test@unfoldingword.org';
const INFRA = {
  id: '00000000-0000-4000-8000-0000000000d1',
  email: 'infra.admin@unfoldingword.org',
};
const TECH = { id: '00000000-0000-4000-8000-0000000000d2', email: 'tech.editor@unfoldingword.org' };
const FRESH = { id: '00000000-0000-4000-8000-0000000000d3', email: 'new.mate@unfoldingword.org' };
const PARTNER = { id: '00000000-0000-4000-8000-0000000000d4', email: 'partner@example.org' };
const FIELD = {
  id: '00000000-0000-4000-8000-0000000000d5',
  email: 'field.worker@unfoldingword.org',
};
const SENSITIVE = {
  id: '00000000-0000-4000-8000-0000000000d6',
  email: 'sensitive.admin@unfoldingword.org',
};
const REPLICA = '00000000-0000-4000-8000-0000000000f1';
const ASKED = '00000000-0000-4000-8000-0000000000f2';
const HELD = '00000000-0000-4000-8000-0000000000f3';
const TECH_GRANT = '00000000-0000-4000-8000-0000000000e2';
const INFRA_VIEW_GRANT = '00000000-0000-4000-8000-0000000000e3';

let fixture: AccessFixture;

beforeAll(async () => {
  fixture = await createAccessFixture();
});

function areaGrant(
  id: string,
  personId: string,
  role: 'admin' | 'editor' | 'viewer',
  area: string,
) {
  return {
    id,
    personId,
    role,
    scopeKind: 'jd_area' as const,
    scopeArea: area,
    grantedAt: new Date('2026-11-01T00:00:00.000Z'),
    expiresAt: null,
  };
}

async function scene(db: Database): Promise<void> {
  for (const person of [INFRA, TECH, FRESH]) {
    await seedPerson(db, person);
    await seedRevokedDefaultReading(db, person.id, new Date());
  }
  await seedPerson(db, { ...PARTNER, status: 'pending' });
  await seedGrant(
    db,
    areaGrant('00000000-0000-4000-8000-0000000000e1', INFRA.id, 'admin', '30-39'),
  );
  await seedGrant(db, areaGrant(TECH_GRANT, TECH.id, 'editor', '80-89'));
  await seedGrant(db, areaGrant(INFRA_VIEW_GRANT, TECH.id, 'viewer', '30-39'));
}

async function documentFor(db: Database, email: string, path = accessPath()) {
  const page = await getHtml(db, email, path);
  expect(page.status).toBe(200);
  return { document: new JSDOM(page.text).window.document, text: page.text };
}

function shownText(cell: Element): string {
  const copy = cell.cloneNode(true) as Element;
  for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
  return copy.textContent ?? '';
}

function rowsOf(document: Document, caption: string): string[] {
  const table = [...document.querySelectorAll('main table')].find(
    (found) => found.querySelector('caption')?.textContent === caption,
  );
  return [...(table?.querySelectorAll('tbody tr') ?? [])].map((row) =>
    [...row.querySelectorAll('td')].slice(0, 3).map(shownText).join(' | '),
  );
}

function scopeChoices(document: Document): string[] {
  const select = document.querySelector('form[data-command="grant_role"] select[name="scope"]');
  return [...(select?.querySelectorAll('option') ?? [])].map((option) => option.textContent ?? '');
}

async function send(
  db: Database,
  email: string,
  body: { command: string } & Record<string, unknown>,
) {
  const token = await fixture.sign({ email });
  const raw = await createApp(postgresDeps(db, fixture)).request(
    `/api/acl/commands/${body.command}`,
    {
      method: 'POST',
      headers: { 'cf-access-jwt-assertion': token, 'content-type': 'application/json' },
      body: JSON.stringify({ requestId: randomUUID(), ...body }),
    },
    fixtureAccessEnv,
  );
  return (await raw.json()) as Record<string, unknown>;
}

async function orgAdminSeesEverything(db: Database): Promise<void> {
  await scene(db);
  const { document, text } = await documentFor(db, ROWAN);
  const grants = rowsOf(document, 'Who has access');
  expect(grants).toContain(`${INFRA.email}${INFRA.email} | admin | 30-39 Infrastructure`);
  expect(grants).toContain(`${TECH.email}${TECH.email} | editor | 80-89 Tech & SLR`);
  expect(grants.some((row) => row.includes('admin | Whole organization'))).toBe(true);
  expect(rowsOf(document, 'Waiting for access').map((row) => row.split(' | ')[1])).toEqual([
    'No access yet',
    'Waiting for approval',
  ]);
  expect(scopeChoices(document)[0]).toBe('Whole organization');
  expect(scopeChoices(document)).toHaveLength(11);
  expect(document.querySelector('button[value="approve_person"]')).not.toBeNull();
  expect(document.querySelector('button[value="deactivate_person"]')).not.toBeNull();
  const leaving = [...document.querySelectorAll('select[name="personId"]')].at(-1);
  const choices = [...(leaving?.querySelectorAll('option') ?? [])].map((o) => o.textContent);
  expect(choices).toContain(INFRA.email);
  expect(choices.some((choice) => choice?.includes('rowan'))).toBe(false);
  expect(document.querySelector('nav a[href="/access"]')).not.toBeNull();
  expect(await screenProblems(text)).toEqual([]);
}

async function areaAdminStaysInTheirArea(db: Database): Promise<void> {
  await scene(db);
  const { document, text } = await documentFor(db, INFRA.email);
  expect(rowsOf(document, 'Who has access')).toEqual([
    `${INFRA.email}${INFRA.email} | admin | 30-39 Infrastructure`,
    `${TECH.email}${TECH.email} | viewer | 30-39 Infrastructure`,
  ]);
  expect(text).not.toContain('80-89 Tech');
  expect(scopeChoices(document)).toEqual(['30-39 Infrastructure']);
  expect(document.querySelector('button[value="approve_person"]')).toBeNull();
  expect(document.querySelector('button[value="deactivate_person"]')).toBeNull();
  expect(text).toContain('An org admin approves sign-ins');
  const other = await send(db, INFRA.email, {
    command: 'revoke_role',
    grantId: TECH_GRANT,
  });
  expect(other['reason']).toBe('not_permitted');
  const outside = { personId: FRESH.id, role: 'viewer', scopeKind: 'jd_area', scopeArea: '80-89' };
  const granted = await send(db, INFRA.email, {
    command: 'grant_role',
    ...outside,
    expiresAt: null,
  });
  expect(granted['reason']).toBe('not_permitted');
  expect(await screenProblems(text)).toEqual([]);
}

async function memberSeesOwnGrants(db: Database): Promise<void> {
  await scene(db);
  const { document, text } = await documentFor(db, TECH.email);
  expect(rowsOf(document, 'Who has access')).toEqual([
    `${TECH.email}${TECH.email} | editor | 80-89 Tech & SLR`,
    `${TECH.email}${TECH.email} | viewer | 30-39 Infrastructure`,
  ]);
  expect(document.querySelector('form[data-command]')).toBeNull();
  expect(text).not.toContain('Waiting for access');
  expect(text).not.toContain(INFRA.email);
  expect(await screenProblems(text)).toEqual([]);
}

async function grantAndRevokeShowInPlace(db: Database): Promise<void> {
  await scene(db);
  const grant = { personId: FRESH.id, role: 'viewer', scopeKind: 'jd_area', scopeArea: '30-39' };
  const made = await send(db, INFRA.email, {
    command: 'grant_role',
    ...grant,
    expiresAt: null,
  });
  expect(made['status']).toBe('accepted');
  const after = await documentFor(db, INFRA.email);
  expect(rowsOf(after.document, 'Who has access')).toContain(
    `${FRESH.email}${FRESH.email} | viewer | 30-39 Infrastructure`,
  );
  expect(rowsOf(after.document, 'Waiting for access').join()).not.toContain(FRESH.email);
  const revoked = await send(db, INFRA.email, {
    command: 'revoke_role',
    grantId: INFRA_VIEW_GRANT,
  });
  expect(revoked['status']).toBe('accepted');
  const last = await documentFor(db, INFRA.email, accessPath({ person: TECH.id }));
  expect(rowsOf(last.document, 'Who has access')).toEqual([]);
  expect(rowsOf(last.document, 'Access history')[0]).toContain(`${INFRA.email} | Revoked`);
  const all = await documentFor(db, INFRA.email);
  expect(rowsOf(all.document, 'Access history').some((row) => row.includes('| Granted'))).toBe(
    true,
  );
}

async function historySurvivesBusyAreas(db: Database): Promise<void> {
  await scene(db);
  const made = await send(db, INFRA.email, {
    command: 'grant_role',
    personId: FRESH.id,
    role: 'viewer',
    scopeKind: 'jd_area',
    scopeArea: '30-39',
    expiresAt: null,
  });
  expect(made['status']).toBe('accepted');
  for (let n = 0; n < 12; n += 1) {
    const grant = { personId: FRESH.id, role: 'viewer', scopeKind: 'jd_area', scopeArea: '80-89' };
    await send(db, ROWAN, { command: 'grant_role', ...grant, expiresAt: null });
    const { document } = await documentFor(db, ROWAN, accessPath({ scope: '80-89' }));
    const grantId = document
      .querySelector(`form[data-command="revoke_role"][data-done*="${FRESH.email}"] input`)
      ?.getAttribute('value');
    await send(db, ROWAN, { command: 'revoke_role', grantId });
  }
  const { document } = await documentFor(db, INFRA.email);
  expect(rowsOf(document, 'Access history')).toEqual([
    expect.stringContaining(`${INFRA.email} | Granted`),
  ]);
  const kept = await documentFor(db, INFRA.email, accessPath({ person: PARTNER.id }));
  const chosen = kept.document.querySelector('select[name="person"] option[selected]');
  expect(chosen?.getAttribute('value')).toBe(PARTNER.id);
  const statuses = [...document.querySelectorAll('main table')]
    .find((table) => table.querySelector('caption')?.textContent === 'Who has access')
    ?.querySelectorAll('tbody tr td:nth-child(4)');
  expect([...(statuses ?? [])].map((cell) => cell.textContent)).toEqual([
    'Active',
    'Active',
    'Active',
  ]);
}

async function holdScene(db: Database): Promise<void> {
  await scene(db);
  for (const person of [FIELD, SENSITIVE]) await seedPerson(db, person);
  await seedGrant(
    db,
    areaGrant('00000000-0000-4000-8000-0000000000e5', FIELD.id, 'viewer', '60-69'),
  );
  await seedGrant(
    db,
    areaGrant('00000000-0000-4000-8000-0000000000e6', FIELD.id, 'viewer', '70-79'),
  );
  await seedGrant(
    db,
    areaGrant('00000000-0000-4000-8000-0000000000e7', SENSITIVE.id, 'admin', '60-69'),
  );
  const label = 'Desktop on field-mac';
  await db.insert(replicas).values({ id: REPLICA, personId: FIELD.id, platform: 'desktop', label });
  const requestedAt = new Date(Date.now() - 60_000);
  const base = { replicaId: REPLICA, personId: FIELD.id, reason: 'Field visits', requestedAt };
  await db
    .insert(replicaHolds)
    .values({ ...base, id: ASKED, jdArea: '60-69', status: 'requested' });
  await db.insert(replicaHolds).values({
    ...base,
    id: HELD,
    jdArea: '70-79',
    status: 'granted',
    decidedBy: `human:${SENSITIVE.id}`,
    decidedAt: requestedAt,
    expiresAt: new Date(requestedAt.getTime() + 10 * 24 * 60 * 60 * 1000),
  });
}

function holdForms(document: Document, command: string): string[] {
  return [...document.querySelectorAll(`form[data-command="${command}"] input[name="holdId"]`)].map(
    (input) => input.getAttribute('value') ?? '',
  );
}

async function sensitiveAdminDecidesHolds(db: Database): Promise<void> {
  await holdScene(db);
  const { document, text } = await documentFor(db, SENSITIVE.email);
  expect(rowsOf(document, 'Devices asking to hold a sensitive area')).toEqual([
    `${FIELD.email}${FIELD.email} | Desktop on field-mac | 60-69 Field Programs`,
  ]);
  expect(holdForms(document, 'grant_replica_hold')).toEqual([ASKED]);
  expect(holdForms(document, 'decline_replica_hold')).toEqual([ASKED]);
  expect(
    document.querySelector('form[data-command="grant_replica_hold"] input[name="expiresOn"]'),
  ).not.toBeNull();
  expect(text).toContain('Field visits');
  expect(rowsOf(document, 'Devices holding a sensitive area')).toEqual([]);
  expect(await screenProblems(text)).toEqual([]);
  const org = await documentFor(db, ROWAN);
  expect(rowsOf(org.document, 'Devices holding a sensitive area')).toEqual([
    `${FIELD.email}${FIELD.email} | Desktop on field-mac | 70-79 Field Programs`,
  ]);
  expect(holdForms(org.document, 'revoke_replica_hold')).toEqual([HELD]);
  expect(await screenProblems(org.text)).toEqual([]);
  const other = await documentFor(db, INFRA.email);
  expect(other.text).not.toContain('sensitive area');
  expect(holdForms(other.document, 'grant_replica_hold')).toEqual([]);
  const own = await documentFor(db, FIELD.email);
  expect(rowsOf(own.document, 'Devices asking to hold a sensitive area')).toHaveLength(1);
  expect(holdForms(own.document, 'grant_replica_hold')).toEqual([]);
  expect(holdForms(own.document, 'revoke_replica_hold')).toEqual([HELD]);
}

describe.skipIf(!testServer)('the Access screen shows sensitive holds', () => {
  it('an admin of a sensitive area grants or declines its requests, an org admin revokes live holds, and the holder sees their own', () =>
    withAppDatabase(sensitiveAdminDecidesHolds));
});

describe.skipIf(!testServer)('#154 review: history, filter and status on the Access screen', () => {
  it('an area admin still sees their history after 24 newer changes elsewhere, a filter keeps its person, and each grant row shows status', () =>
    withAppDatabase(historySurvivesBusyAreas));
});

describe.skipIf(!testServer)('#154 the Access screen', () => {
  it('an org admin sees every grant, who is waiting, and may grant in every scope', () =>
    withAppDatabase(orgAdminSeesEverything));
  it('an area admin sees and changes only the grants on their own area', () =>
    withAppDatabase(areaAdminStaysInTheirArea));
  it('a person with no admin grant sees only their own grants and no controls', () =>
    withAppDatabase(memberSeesOwnGrants));
  it('a grant and a revoke show on the next load, each with its history line', () =>
    withAppDatabase(grantAndRevokeShowInPlace));
});
