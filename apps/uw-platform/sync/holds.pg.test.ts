import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { SYNC_PROTOCOL, principalSchema, type Principal } from '@uw/contracts';
import { serviceTokenPrincipal } from '@uw/core/principal';
import type { Database } from '@uw/db/client';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import {
  caller,
  idsOf,
  pageIn,
  personWith,
  registered,
  syncAt,
  syncUntilDone,
  type SyncCall,
  type Synced,
} from '../testing/sync-world.ts';
import { holdsForReview } from './hold-reads.ts';
import { expireHolds } from './holds.ts';

const DAY = 24 * 60 * 60 * 1000;
const inDays = (days: number) => new Date(syncAt.getTime() + days * DAY);
const until = inDays(10).toISOString();

type Audit = { action: string; actor: string; rows: number | null };

async function auditOf(db: Database, holdId: string): Promise<Audit[]> {
  const rows = await db.execute<Audit>(sql`
    SELECT action, actor, rows FROM replica_hold_audit WHERE hold_id = ${holdId} ORDER BY at, action`);
  return [...rows];
}

function agentOf(person: Principal): Principal {
  return principalSchema.parse({
    identity: `agent:${person.personId ?? ''}/laptop`,
    kind: 'agent',
    personId: person.personId,
    email: null,
    grants: person.grants,
    interactive: true,
  });
}

function asked(replicaId: string, area = '60-69') {
  const requestId = randomUUID();
  return {
    command: 'request_replica_hold',
    requestId,
    replicaId,
    area,
    reason: 'Field visits in January',
  };
}

function granting(holdId: string, expiresAt = until) {
  return { command: 'grant_replica_hold', requestId: randomUUID(), holdId, expiresAt };
}

function byHold(command: string, holdId: string) {
  return { command, requestId: randomUUID(), holdId };
}

async function send(call: SyncCall, body: { readonly command: string }, at?: Date) {
  const sent = await call('POST', `/commands/${body.command}`, body, at);
  return sent.body['status'] === 'accepted' ? 'accepted' : String(sent.body['reason']);
}

type Field = {
  readonly holder: Principal;
  readonly admin: Principal;
  readonly page: string;
  readonly call: SyncCall;
  readonly replicaId: string;
  readonly cursor: string;
};

async function fieldWorld(db: Database, platform: 'browser' | 'desktop'): Promise<Field> {
  const holder = await personWith(db, 'fie', [{ role: 'viewer', area: '60-69' }]);
  const admin = await personWith(db, 'adm', [{ role: 'admin', area: '60-69' }]);
  const page = await pageIn(db, '60-69', 'Field notes');
  const call = caller(db, holder);
  const { replicaId, cursor } = await registered(call, 'Desktop on fie-mac', platform);
  return { holder, admin, page, call, replicaId, cursor };
}

async function heldBy(db: Database, field: Field): Promise<string> {
  const request = asked(field.replicaId);
  expect(await send(field.call, request)).toBe('accepted');
  expect(await send(caller(db, field.admin), granting(request.requestId))).toBe('accepted');
  return request.requestId;
}

async function syncAfter(
  call: SyncCall,
  replicaId: string,
  start: Synced,
  at: Date,
): Promise<{ readonly resynced: boolean; readonly synced: Synced }> {
  const body = { protocol: SYNC_PROTOCOL, replicaId, cursor: start.cursor, held: start.areas };
  const sent = await call('POST', '/pull', body, at);
  const resynced = sent.body['status'] === 'resync';
  const from = resynced
    ? { cursor: String(sent.body['cursor']), held: [] }
    : { cursor: start.cursor, held: start.areas };
  return { resynced, synced: await syncUntilDone(call, replicaId, from, at) };
}

function expectGone(after: { readonly resynced: boolean; readonly synced: Synced }, page: string) {
  expect(after.resynced || after.synced.purged.includes('60-69')).toBe(true);
  expect(after.synced.areas).toEqual([]);
  expect(after.synced.holds).toEqual([]);
  expect(idsOf(after.synced, 'pages')).not.toContain(page);
}

async function browserNeverHolds(db: Database): Promise<void> {
  const field = await fieldWorld(db, 'browser');
  expect(await send(field.call, asked(field.replicaId))).toBe('not_permitted');
  const holdId = randomUUID();
  await db.execute(sql`INSERT INTO replica_holds
      (id, replica_id, person_id, jd_area, reason, status, decided_by, decided_at, expires_at)
    VALUES (${holdId}, ${field.replicaId}, ${field.holder.personId}, '60-69', 'Planted', 'granted',
      ${field.admin.identity}, ${syncAt.toISOString()}::timestamptz, ${until}::timestamptz)`);
  const synced = await syncUntilDone(field.call, field.replicaId, {
    cursor: field.cursor,
    held: [],
  });
  expect(synced.areas).toEqual([]);
  expect(idsOf(synced, 'pages')).toEqual([]);
  expect(synced.holds).toEqual([]);
  expect(await auditOf(db, holdId)).toEqual([]);
}

async function desktopHoldsAndAudits(db: Database): Promise<void> {
  const field = await fieldWorld(db, 'desktop');
  const holdId = await heldBy(db, field);
  const synced = await syncUntilDone(field.call, field.replicaId, {
    cursor: field.cursor,
    held: [],
  });
  expect(synced.areas).toEqual(['60-69']);
  expect(idsOf(synced, 'pages')).toEqual([field.page]);
  expect(synced.holds).toEqual([{ area: '60-69', until }]);
  expect(synced.maxOfflineDays).toBe(10);
  const audit = await auditOf(db, holdId);
  const serves = audit.filter((row) => row.action === 'serve');
  expect(audit.map((row) => row.action).filter((action) => action !== 'serve')).toEqual([
    'grant',
    'request',
  ]);
  expect(serves.length).toBeGreaterThan(0);
  for (const serve of serves) {
    expect(serve.actor).toBe(field.holder.identity);
    expect(serve.rows).toBeGreaterThan(0);
  }
}

async function lapsedHoldsPurge(db: Database): Promise<void> {
  const field = await fieldWorld(db, 'desktop');
  const holdId = await heldBy(db, field);
  const first = await syncUntilDone(field.call, field.replicaId, {
    cursor: field.cursor,
    held: [],
  });
  const later = inDays(11);
  expect(await expireHolds(db, { actor: 'agent:system', at: later })).toBe(1);
  const expired = await syncAfter(field.call, field.replicaId, first, later);
  expectGone(expired, field.page);
  expect((await auditOf(db, holdId)).map((row) => row.action)).toContain('expire');
  const request = asked(field.replicaId);
  expect(await send(field.call, request, later)).toBe('accepted');
  const regrant = granting(request.requestId, inDays(20).toISOString());
  expect(await send(caller(db, field.admin), regrant, later)).toBe('accepted');
  const back = await syncAfter(field.call, field.replicaId, expired.synced, later);
  expect(back.synced.areas).toEqual(['60-69']);
  expect(idsOf(back.synced, 'pages')).toContain(field.page);
  const revoke = byHold('revoke_replica_hold', request.requestId);
  expect(await send(field.call, revoke, later)).toBe('accepted');
  expectGone(await syncAfter(field.call, field.replicaId, back.synced, later), field.page);
}

async function onlyAnotherAdminGrants(db: Database): Promise<void> {
  const field = await fieldWorld(db, 'desktop');
  const self = await personWith(db, 'sel', [{ role: 'admin', area: '70-79' }]);
  const selfCall = caller(db, self);
  const own = await registered(selfCall, 'Desktop on sel-pc', 'desktop');
  const ownRequest = asked(own.replicaId, '70-79');
  expect(await send(selfCall, ownRequest)).toBe('accepted');
  expect(await send(selfCall, granting(ownRequest.requestId))).toBe('second_admin_required');
  const request = asked(field.replicaId);
  expect(await send(field.call, request)).toBe('accepted');
  const editor = await personWith(db, 'edi', [{ role: 'editor', area: '60-69' }]);
  const elsewhere = await personWith(db, 'els', [{ role: 'admin', area: '10-19' }]);
  for (const actor of [editor, elsewhere, field.holder])
    expect(await send(caller(db, actor), granting(request.requestId))).toBe('not_permitted');
  for (const actor of [agentOf(field.admin), serviceTokenPrincipal('svc-holds')])
    expect(await send(caller(db, actor), granting(request.requestId))).toBe('not_permitted');
  const adminCall = caller(db, field.admin);
  const tooLong = inDays(91).toISOString();
  expect(await send(adminCall, granting(request.requestId, tooLong))).toBe('invalid_value');
  const past = inDays(-1).toISOString();
  expect(await send(adminCall, granting(request.requestId, past))).toBe('expiry_in_past');
  const boss = await personWith(db, 'bos', [{ role: 'admin', area: null }]);
  expect(await send(caller(db, boss), granting(request.requestId))).toBe('accepted');
  expect(await send(adminCall, granting(request.requestId))).toBe('grant_not_found');
}

async function requestsAreChecked(db: Database): Promise<void> {
  const field = await fieldWorld(db, 'desktop');
  const stranger = await personWith(db, 'str', [{ role: 'viewer', area: '60-69' }]);
  expect(await send(caller(db, stranger), asked(field.replicaId))).toBe('not_permitted');
  expect(await send(field.call, asked(field.replicaId, '70-79'))).toBe('not_permitted');
  const first = asked(field.replicaId);
  expect(await send(field.call, first)).toBe('accepted');
  expect(await send(field.call, asked(field.replicaId))).toBe('grant_exists');
  expect(await send(caller(db, field.admin), byHold('decline_replica_hold', first.requestId))).toBe(
    'accepted',
  );
  expect(await send(caller(db, field.admin), granting(first.requestId))).toBe('grant_not_found');
  expect(await send(field.call, asked(field.replicaId))).toBe('accepted');
  expect((await auditOf(db, first.requestId)).map((row) => row.action)).toEqual([
    'decline',
    'request',
  ]);
}

async function revokingTheReplicaRevokesItsHolds(db: Database): Promise<void> {
  const field = await fieldWorld(db, 'desktop');
  const holdId = await heldBy(db, field);
  const revoke = { command: 'revoke_replica', requestId: randomUUID(), replicaId: field.replicaId };
  expect((await field.call('POST', '/commands/revoke_replica', revoke)).status).toBe(200);
  const rows = await db.execute<{ status: string }>(
    sql`SELECT status FROM replica_holds WHERE id = ${holdId}`,
  );
  expect([...rows]).toEqual([{ status: 'revoked' }]);
  expect((await auditOf(db, holdId)).map((row) => row.action)).toContain('revoke');
}

async function holdsSurviveNothingButTheirOwnArea(db: Database): Promise<void> {
  const field = await fieldWorld(db, 'desktop');
  await heldBy(db, field);
  const reply = await field.call('POST', '/pull', {
    protocol: SYNC_PROTOCOL,
    replicaId: field.replicaId,
    cursor: field.cursor,
    held: [],
  });
  expect(reply.body['protocol']).toBe(SYNC_PROTOCOL);
  const other = await pageIn(db, '70-79', 'Other field');
  const synced = await syncUntilDone(field.call, field.replicaId, {
    cursor: field.cursor,
    held: [],
  });
  expect(idsOf(synced, 'pages')).not.toContain(other);
}

async function adminsReviewHolds(db: Database): Promise<void> {
  const field = await fieldWorld(db, 'desktop');
  const request = asked(field.replicaId);
  expect(await send(field.call, request)).toBe('accepted');
  const review = await holdsForReview(db, field.admin, syncAt);
  expect(review.requested).toEqual([
    expect.objectContaining({
      holdId: request.requestId,
      area: '60-69',
      device: 'Desktop on fie-mac',
      manageable: true,
      own: false,
    }),
  ]);
  const elsewhere = await personWith(db, 'els', [{ role: 'admin', area: '10-19' }]);
  expect(await holdsForReview(db, elsewhere, syncAt)).toEqual({ requested: [], live: [] });
  const own = await holdsForReview(db, field.holder, syncAt);
  expect(own.requested.map((line) => [line.own, line.manageable])).toEqual([[true, false]]);
  expect(await send(caller(db, field.admin), granting(request.requestId))).toBe('accepted');
  const granted = await holdsForReview(db, field.admin, syncAt);
  expect(granted.requested).toEqual([]);
  expect(granted.live.map((line) => line.expiresAt?.toISOString())).toEqual([until]);
  expect(await holdsForReview(db, field.admin, inDays(11))).toEqual({ requested: [], live: [] });
}

async function commentOn(db: Database, pageId: string, author: Principal): Promise<string> {
  const id = randomUUID();
  await db.execute(sql`INSERT INTO page_comments (id, page_id, author, body_md, created_at)
    VALUES (${id}, ${pageId}, ${author.identity}, 'A field note', ${syncAt.toISOString()}::timestamptz)`);
  return id;
}

const servesOf = async (db: Database, holdId: string) =>
  (await auditOf(db, holdId)).filter((row) => row.action === 'serve').map((row) => row.rows);

type Seen = { readonly synced: Synced; readonly ids: readonly string[] };

async function syncUntilSeen(
  field: { readonly call: SyncCall; readonly replicaId: string },
  start: { readonly cursor: string; readonly held: readonly string[] },
  wanted: string,
): Promise<Seen> {
  const ids: string[] = [];
  let from = start;
  for (let tries = 1; tries <= 100; tries += 1) {
    const synced = await syncUntilDone(field.call, field.replicaId, from);
    ids.push(...idsOf(synced, 'page_comments'));
    if (ids.includes(wanted)) return { synced, ids };
    from = { cursor: synced.cursor, held: synced.areas };
    await new Promise((settle) => setTimeout(settle, 100));
  }
  throw new Error(`comment ${wanted} was never sent`);
}

async function childRowsAreAudited(db: Database): Promise<void> {
  const field = await fieldWorld(db, 'desktop');
  const holdId = await heldBy(db, field);
  const first = await commentOn(db, field.page, field.admin);
  const booted = await syncUntilSeen(field, { cursor: field.cursor, held: [] }, first);
  expect(booted.ids).toEqual([first]);
  const bootServes = await servesOf(db, holdId);
  const pages = idsOf(booted.synced, 'pages').length;
  expect(sumOf(bootServes)).toBeGreaterThan(pages);
  const second = await commentOn(db, field.page, field.admin);
  const from = { cursor: booted.synced.cursor, held: booted.synced.areas };
  const after = await syncUntilSeen(field, from, second);
  expect(after.ids.every((id) => id === first || id === second)).toBe(true);
  const served = await servesOf(db, holdId);
  expect(served.length).toBeGreaterThan(bootServes.length);
  expect(served.every((rows) => (rows ?? 0) > 0)).toBe(true);
  expect(sumOf(served) - sumOf(bootServes)).toBeGreaterThanOrEqual(after.ids.length);
}

const sumOf = (rows: readonly (number | null)[]) =>
  rows.reduce<number>((sum, count) => sum + (count ?? 0), 0);

async function sealFallsByTheHoldEnd(db: Database): Promise<void> {
  const field = await fieldWorld(db, 'desktop');
  const request = asked(field.replicaId);
  expect(await send(field.call, request)).toBe('accepted');
  const ending = new Date(inDays(10).getTime() + 60 * 60 * 1000).toISOString();
  expect(await send(caller(db, field.admin), granting(request.requestId, ending))).toBe('accepted');
  const synced = await syncUntilDone(field.call, field.replicaId, {
    cursor: field.cursor,
    held: [],
  });
  expect(synced.maxOfflineDays).toBe(10);
}

async function sealingEndsTheHolds(db: Database): Promise<void> {
  const field = await fieldWorld(db, 'desktop');
  const request = asked(field.replicaId);
  expect(await send(field.call, request)).toBe('accepted');
  const ending = inDays(60).toISOString();
  expect(await send(caller(db, field.admin), granting(request.requestId, ending))).toBe('accepted');
  const synced = await syncUntilDone(field.call, field.replicaId, {
    cursor: field.cursor,
    held: [],
  });
  const late = inDays(synced.maxOfflineDays + 1);
  const body = { protocol: SYNC_PROTOCOL, replicaId: field.replicaId, cursor: synced.cursor };
  const sent = await field.call('POST', '/pull', { ...body, held: synced.areas }, late);
  expect(sent.body['status']).toBe('sealed');
  const rows = await db.execute<{ status: string }>(
    sql`SELECT status FROM replica_holds WHERE id = ${request.requestId}`,
  );
  expect([...rows]).toEqual([{ status: 'revoked' }]);
  const audit = await auditOf(db, request.requestId);
  expect(audit.filter((row) => row.action === 'revoke')).toEqual([
    { action: 'revoke', actor: field.holder.identity, rows: null },
  ]);
  expect(await holdsForReview(db, field.admin, late)).toEqual({ requested: [], live: [] });
}

describe.skipIf(!testServer)('a sensitive hold', () => {
  it('audits every row served from a held area, comments included, with its count', () =>
    withAppDatabase(childRowsAreAudited));

  it('lowers the seal to a whole day no later than the hold’s end', () =>
    withAppDatabase(sealFallsByTheHoldEnd));

  it('revokes the holds of a replica it seals, with an audit row naming the pull that sealed it', () =>
    withAppDatabase(sealingEndsTheHolds));

  it('shows area admins the requests and live holds of their areas, and the person their own', () =>
    withAppDatabase(adminsReviewHolds));

  it('OF-15 a browser replica is never sent a sensitive area, even with a hold row', () =>
    withAppDatabase(browserNeverHolds));

  it('OF-16 a desktop replica with a live hold is sent that area, and every serve is audited', () =>
    withAppDatabase(desktopHoldsAndAudits));

  it('OF-17 an expired or revoked hold purges the area on the next pull', () =>
    withAppDatabase(lapsedHoldsPurge));

  it('OF-18 only an area admin other than the holder may grant, and agents and service tokens are refused', () =>
    withAppDatabase(onlyAnotherAdminGrants));

  it('asks for a hold only on the person’s own desktop, in an area they read, once at a time', () =>
    withAppDatabase(requestsAreChecked));

  it('revokes every hold of a replica that is revoked, with an audit row', () =>
    withAppDatabase(revokingTheReplicaRevokesItsHolds));

  it('sends the held area and no other sensitive area', () =>
    withAppDatabase(holdsSurviveNothingButTheirOwnArea));
});
