import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Principal } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { seedMeeting } from '../testing/assist-rig.ts';
import { requestAs } from '../testing/comms-pages.ts';
import { emailOf, idOf, rigOf } from '../testing/meetings-rig.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { readPage } from '../pages/store.ts';
import { meetingRecord } from './meetings/reads.ts';

const ENDPOINT = '/api/comms/commands';

async function send(db: Database, actor: Principal, name: string, fields: object) {
  const json = { command: name, requestId: randomUUID(), ...fields };
  const response = await requestAs(db, emailOf(actor), `${ENDPOINT}/${name}`, { json });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

async function linesBecomeTasksAndDecisions(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const meeting = await seedMeeting(db, rig.ana, [rig.ben]);
  const line = { transcriptPageId: meeting.transcriptPageId, line: 2 };
  const task = {
    ...line,
    title: 'Send the Ruth budget',
    ownerPersonId: idOf(rig.ben),
    due: '2026-11-27',
  };
  const refused = await send(db, rig.vic, 'suggest_task_from_line', task);
  expect(refused).toMatchObject({ status: 403, body: { reason: 'not_permitted' } });
  const suggested = await send(db, rig.ana, 'suggest_task_from_line', task);
  expect(suggested).toMatchObject({ status: 200, body: { status: 'accepted' } });
  const record = await meetingRecord(db, rig.ana, meeting.meetingPageId, new Date());
  expect(record?.tasks).toEqual([
    expect.objectContaining({ status: 'suggested', origin: 'meeting', line: 2 }),
  ]);
  const missing = await send(db, rig.ana, 'suggest_task_from_line', { ...task, line: 40 });
  expect(missing.body).toMatchObject({ reason: 'invalid_value' });
  const captured = await send(db, rig.ana, 'capture_line_as_decision', line);
  expect(captured.body).toMatchObject({ status: 'accepted' });
  const page = await readPage(db, rig.ana, meeting.meetingPageId, new Date());
  expect(page?.bodyMd).toContain('## Decisions');
  expect(page?.bodyMd).toContain('Ben Okafor: I will send the Ruth budget by Friday. (line 2)');
}

async function onlyAPermittedConfirmerConfirms(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const meeting = await seedMeeting(db, rig.ben, [rig.ana]);
  const task = {
    transcriptPageId: meeting.transcriptPageId,
    line: 1,
    title: 'Welcome note',
    ownerPersonId: idOf(rig.ana),
    due: null,
  };
  expect((await send(db, rig.ben, 'suggest_task_from_line', task)).body).toMatchObject({
    status: 'accepted',
  });
  const record = await meetingRecord(db, rig.ben, meeting.meetingPageId, new Date());
  const taskId = record?.tasks[0]?.taskId ?? '';
  const admin = await send(db, rig.ada, 'confirm_task', { taskId });
  expect(admin).toMatchObject({ status: 403, body: { reason: 'not_task_confirmer' } });
  const confirmed = await send(db, rig.ana, 'confirm_task', { taskId });
  expect(confirmed.body).toMatchObject({ status: 'accepted' });
  const again = await send(db, rig.ana, 'dismiss_task', { taskId });
  expect(again).toMatchObject({ status: 409, body: { reason: 'task_not_suggested' } });
}

async function refusesUnknownMalformedAndUnwired(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const meeting = await seedMeeting(db, rig.ana);
  const unknown = await send(db, rig.ana, 'approve_meeting', {});
  expect(unknown.body).toMatchObject({ reason: 'not_wired' });
  const malformed = await send(db, rig.ana, 'confirm_task', { taskId: 'x' });
  expect(malformed.body).toMatchObject({ reason: 'malformed_command' });
  const topic = { pageId: meeting.meetingPageId, topic: 'Ruth sync' };
  expect((await send(db, rig.ana, 'link_topic', topic)).body).toMatchObject({
    reason: 'not_wired',
  });
  const assist = { meetingPageId: meeting.meetingPageId, want: 'both' };
  expect((await send(db, rig.ana, 'request_meeting_assist', assist)).body).toMatchObject({
    status: 'error',
  });
  const check = await send(db, rig.ada, 'check_channel_now', { jdArea: '80-89' });
  expect(check.body).toMatchObject({ status: 'accepted' });
  const viewer = await send(db, rig.vic, 'check_channel_now', { jdArea: '80-89' });
  expect(viewer.body).toMatchObject({ reason: 'not_permitted' });
}

describe.skipIf(!testServer)('#254 the comms command routes', () => {
  it('a transcript line becomes a suggested task or a captured decision for a writer only', () =>
    withAppDatabase(linesBecomeTasksAndDecisions));

  it('CM-17 confirm_task by route accepts only an assignee or the organizer', () =>
    withAppDatabase(onlyAPermittedConfirmerConfirms));

  it('refuses an unknown command, a malformed body and unwired chat', () =>
    withAppDatabase(refusesUnknownMalformedAndUnwired));
});
