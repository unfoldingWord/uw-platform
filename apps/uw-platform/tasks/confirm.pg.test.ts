import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Principal, SetPropertyCommand } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { meetings, taskOrigins, tasks } from '@uw/db/schema';
import { seedPage } from '@uw/db/test-seed';
import { ensureBuiltIns } from '../collections/builtins/seed.ts';
import { setProperty } from '../collections/rows.ts';
import { agentOf } from '../testing/kernel.ts';
import { collectionsAt, personWith, requestOf, rowIn } from '../testing/collections.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { confirmTask, dismissTask } from './confirm.ts';
import { suggestTask } from './suggest.ts';

const AREA = '80-89';
const at = collectionsAt;

type Rig = {
  readonly ana: Principal;
  readonly ben: Principal;
  readonly olu: Principal;
  readonly vic: Principal;
};

function idOf(actor: Principal): string {
  if (actor.personId === null) throw new Error('a test person has an id');
  return actor.personId;
}

function withRig(work: (db: Database, rig: Rig) => Promise<void>) {
  return withAppDatabase(async (db) => {
    await ensureBuiltIns(db, collectionsAt);
    const home = { role: 'viewer', area: '00-09' } as const;
    const editor = [{ role: 'editor', area: AREA }, home] as const;
    const ana = await personWith(db, 'ana', editor);
    const ben = await personWith(db, 'ben', editor);
    const olu = await personWith(db, 'olu', editor);
    const vic = await personWith(db, 'vic', [{ role: 'viewer', area: AREA }, home]);
    await work(db, { ana, ben, olu, vic });
  });
}

async function suggested(db: Database, by: Principal, assignees: readonly string[]) {
  const taskId = randomUUID();
  const task = { taskId, jdArea: AREA, title: 'Send the notes', pageId: null, due: null };
  const made = await suggestTask(
    db,
    by,
    { ...task, assignees: [...assignees], source: '', description: '' },
    { traceId: randomUUID(), at },
  );
  expect(made).toEqual({ ok: true, taskId, status: 'suggested' });
  return taskId;
}

async function fromMeeting(db: Database, taskId: string, organizer: Principal) {
  const pageId = randomUUID();
  await seedPage(db, {
    id: pageId,
    type: 'meeting',
    jdArea: AREA,
    slug: `meeting-2026-11-20-${pageId.slice(0, 8)}`,
    title: 'Weekly',
    bodyMd: '',
    status: 'active',
    frontmatter: { timeZone: null },
  });
  await db.insert(meetings).values({
    pageId,
    jdArea: AREA,
    organizerPersonId: idOf(organizer),
    startsAt: new Date('2026-11-20T10:00:00.000Z'),
    endsAt: new Date('2026-11-20T11:00:00.000Z'),
    createdBy: organizer.identity,
    createdAt: at,
  });
  await db.insert(taskOrigins).values({
    taskId,
    origin: 'meeting',
    meetingPageId: pageId,
    recordedBy: organizer.identity,
    recordedAt: at,
  });
}

function command<N extends 'confirm_task' | 'dismiss_task'>(name: N, taskId: string) {
  return { command: name, requestId: randomUUID(), taskId };
}

function write() {
  return { traceId: randomUUID(), at };
}

function cell(taskId: string, property: string, value: SetPropertyCommand['value']) {
  return {
    command: 'set_property',
    requestId: randomUUID(),
    collection: 'tasks',
    rowId: taskId,
    property,
    value,
  } as const;
}

async function statusOf(db: Database, taskId: string): Promise<string | undefined> {
  const [row] = await db.select({ status: tasks.status }).from(tasks).where(eq(tasks.id, taskId));
  return row?.status;
}

async function provesStrangerRefused(db: Database, { ana, ben }: Rig) {
  const taskId = await suggested(db, ana, [idOf(ana)]);
  expect(await confirmTask(db, ben, command('confirm_task', taskId), write())).toEqual({
    ok: false,
    reason: 'not_task_confirmer',
  });
  expect(await setProperty(db, cell(taskId, 'status', 'open'), requestOf(ben))).toMatchObject({
    reason: 'not_task_confirmer',
  });
  expect(await statusOf(db, taskId)).toBe('suggested');
}

async function provesAssigneeConfirms(db: Database, { ana, ben }: Rig) {
  const taskId = await suggested(db, ben, [idOf(ana)]);
  expect(await confirmTask(db, ana, command('confirm_task', taskId), write())).toEqual({
    ok: true,
    taskId,
    status: 'open',
  });
  expect(await confirmTask(db, ana, command('confirm_task', taskId), write())).toEqual({
    ok: false,
    reason: 'task_not_suggested',
  });
  const byCell = await suggested(db, ben, [idOf(ana)]);
  expect(await setProperty(db, cell(byCell, 'status', 'open'), requestOf(ana))).toMatchObject({
    status: 'accepted',
  });
  expect(await statusOf(db, byCell)).toBe('open');
}

async function provesOrganizerConfirms(db: Database, { ana, ben, olu }: Rig) {
  const taskId = await suggested(db, ben, [idOf(ana)]);
  await fromMeeting(db, taskId, olu);
  expect(await confirmTask(db, olu, command('confirm_task', taskId), write())).toMatchObject({
    ok: true,
    status: 'open',
  });
}

async function provesAgentNeverConfirms(db: Database, { ana }: Rig) {
  const agent = agentOf(ana, 'laptop');
  const taskId = await suggested(db, ana, [idOf(ana)]);
  expect(await confirmTask(db, agent, command('confirm_task', taskId), write())).toEqual({
    ok: false,
    reason: 'not_permitted',
  });
  expect(await setProperty(db, cell(taskId, 'status', 'open'), requestOf(agent))).toMatchObject({
    reason: 'not_permitted',
  });
  expect(await statusOf(db, taskId)).toBe('suggested');
}

async function provesReaderAssigneeRefused(db: Database, { ana, vic }: Rig) {
  const taskId = await suggested(db, ana, [idOf(vic)]);
  expect(await confirmTask(db, vic, command('confirm_task', taskId), write())).toEqual({
    ok: false,
    reason: 'not_permitted',
  });
  expect(await statusOf(db, taskId)).toBe('suggested');
}

async function provesAssignYourself(db: Database, { ana, ben }: Rig) {
  const taskId = await suggested(db, ana, []);
  expect(await confirmTask(db, ben, command('confirm_task', taskId), write())).toMatchObject({
    reason: 'not_task_confirmer',
  });
  expect(
    await setProperty(db, cell(taskId, 'assignees', [idOf(ben)]), requestOf(ben)),
  ).toMatchObject({ status: 'accepted' });
  expect(await confirmTask(db, ben, command('confirm_task', taskId), write())).toMatchObject({
    ok: true,
  });
}

async function provesNoJoiningAnAssignedTask(db: Database, { ana, ben }: Rig) {
  const taskId = await suggested(db, ana, [idOf(ana)]);
  const joined = [idOf(ana), idOf(ben)];
  expect(await setProperty(db, cell(taskId, 'assignees', joined), requestOf(ben))).toMatchObject({
    reason: 'not_task_confirmer',
  });
}

async function provesDismissRule(db: Database, { ana, ben, olu }: Rig) {
  const taskId = await suggested(db, ben, [idOf(ana)]);
  expect(await dismissTask(db, ben, command('dismiss_task', taskId), write())).toEqual({
    ok: false,
    reason: 'not_task_confirmer',
  });
  expect(await dismissTask(db, ana, command('dismiss_task', taskId), write())).toEqual({
    ok: true,
    taskId,
    status: 'dismissed',
  });
  const organized = await suggested(db, ben, [idOf(ana)]);
  await fromMeeting(db, organized, olu);
  expect(await dismissTask(db, olu, command('dismiss_task', organized), write())).toMatchObject({
    ok: true,
    status: 'dismissed',
  });
}

async function provesCellDismissNeedsConfirmer(db: Database, { ana, ben }: Rig) {
  const taskId = await suggested(db, ana, [idOf(ana)]);
  expect(await setProperty(db, cell(taskId, 'status', 'dismissed'), requestOf(ben))).toMatchObject({
    reason: 'not_task_confirmer',
  });
  expect(await statusOf(db, taskId)).toBe('suggested');
  expect(await setProperty(db, cell(taskId, 'status', 'dismissed'), requestOf(ana))).toMatchObject({
    status: 'accepted',
  });
  expect(await statusOf(db, taskId)).toBe('dismissed');
}

type Dismissal = (db: Database, rig: Rig, taskId: string) => Promise<void>;

const dismissedByCommand: Dismissal = async (db, { ana }, taskId) => {
  expect(await dismissTask(db, ana, command('dismiss_task', taskId), write())).toMatchObject({
    ok: true,
  });
};

const dismissedByCell: Dismissal = async (db, { ana }, taskId) => {
  expect(await setProperty(db, cell(taskId, 'status', 'dismissed'), requestOf(ana))).toMatchObject({
    status: 'accepted',
  });
};

async function strangerCannotRevive(db: Database, { ana, ben }: Rig, taskId: string) {
  for (const status of ['open', 'suggested', 'in_progress']) {
    expect(await setProperty(db, cell(taskId, 'status', status), requestOf(ben))).toMatchObject({
      reason: 'not_task_confirmer',
    });
  }
  const joined = [idOf(ana), idOf(ben)];
  expect(await setProperty(db, cell(taskId, 'assignees', joined), requestOf(ben))).toMatchObject({
    reason: 'not_task_confirmer',
  });
  const agent = agentOf(ana, 'laptop');
  expect(await setProperty(db, cell(taskId, 'status', 'open'), requestOf(agent))).toMatchObject({
    reason: 'not_permitted',
  });
  expect(await statusOf(db, taskId)).toBe('dismissed');
}

function provesNoReviveWithoutConfirmer(dismissal: Dismissal) {
  return async (db: Database, rig: Rig) => {
    const taskId = await suggested(db, rig.ana, [idOf(rig.ana)]);
    await dismissal(db, rig, taskId);
    await strangerCannotRevive(db, rig, taskId);
    expect(await setProperty(db, cell(taskId, 'status', 'open'), requestOf(rig.ana))).toMatchObject(
      { status: 'accepted' },
    );
    expect(await statusOf(db, taskId)).toBe('open');
    expect(
      await setProperty(db, cell(taskId, 'status', 'dismissed'), requestOf(rig.ben)),
    ).toMatchObject({ status: 'accepted' });
  };
}

async function provesOrdinaryDismissedReopens(db: Database, { ben }: Rig) {
  const title = 'Book the venue';
  const taskId = await rowIn(db, ben, { collection: 'tasks', jdArea: AREA, title });
  expect(await statusOf(db, taskId)).toBe('open');
  expect(await setProperty(db, cell(taskId, 'status', 'dismissed'), requestOf(ben))).toMatchObject({
    status: 'accepted',
  });
  expect(await setProperty(db, cell(taskId, 'status', 'open'), requestOf(ben))).toMatchObject({
    status: 'accepted',
  });
  expect(await statusOf(db, taskId)).toBe('open');
}

describe.skipIf(!testServer)('ADR 0059 only a person named on the task confirms it', () => {
  it('CM-17 an editor who is neither assignee nor organizer cannot confirm, by command or by status cell', () =>
    withRig(provesStrangerRefused));
  it('an assignee holding write confirms', () => withRig(provesAssigneeConfirms));
  it('the meeting organizer confirms', () => withRig(provesOrganizerConfirms));
  it('an agent never confirms', () => withRig(provesAgentNeverConfirms));
  it('an assignee without write cannot confirm', () => withRig(provesReaderAssigneeRefused));
  it('assign yourself then confirm works on an unassigned task', () =>
    withRig(provesAssignYourself));
  it('an editor cannot add themselves to a suggested task someone else holds', () =>
    withRig(provesNoJoiningAnAssignedTask));
  it('dismiss stays allowed to an assignee or the organizer', () => withRig(provesDismissRule));
  it('dismissing a suggestion needs an assignee or the organizer by command and by status cell', () =>
    withRig(provesCellDismissNeedsConfirmer));
  it('a suggestion dismissed by command is not confirmed by a stranger reopening it', () =>
    withRig(provesNoReviveWithoutConfirmer(dismissedByCommand)));
  it('a suggestion dismissed by status cell is not confirmed by a stranger reopening it', () =>
    withRig(provesNoReviveWithoutConfirmer(dismissedByCell)));
  it('an ordinary dismissed task still reopens for any editor', () =>
    withRig(provesOrdinaryDismissedReopens));
});
