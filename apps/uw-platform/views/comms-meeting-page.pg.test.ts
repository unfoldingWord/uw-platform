import { randomUUID } from 'node:crypto';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import type { Principal } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { proposeLink } from '../comms/assist/links.ts';
import { captureLineAsDecision, suggestTaskFromLine } from '../comms/lines.ts';
import { recordingBucket } from '../comms/testing/recording-bucket.ts';
import { seedMeeting, type SeededMeeting } from '../testing/assist-rig.ts';
import { seedStoredRecording } from '../testing/comms-pages.ts';
import { emailOf, idOf, rigOf, seedEntity, type Rig } from '../testing/meetings-rig.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { screenProblems } from '../testing/screen-checks.ts';
import { getHtml } from '../testing/views.ts';

type World = {
  readonly rig: Rig;
  readonly meeting: SeededMeeting;
  readonly recordingId: string;
  readonly entityId: string;
};

function write() {
  return { traceId: randomUUID(), at: new Date(), newId: () => randomUUID() };
}

function line(meeting: SeededMeeting, n: number) {
  return {
    command: 'x',
    requestId: randomUUID(),
    transcriptPageId: meeting.transcriptPageId,
    line: n,
  };
}

async function seedTasks(db: Database, rig: Rig, meeting: SeededMeeting): Promise<void> {
  const owned = {
    ...line(meeting, 2),
    command: 'suggest_task_from_line' as const,
    title: 'Send the Ruth budget',
    ownerPersonId: idOf(rig.ben),
    due: '2026-11-27',
  };
  expect((await suggestTaskFromLine(db, rig.ana, owned, write())).ok).toBe(true);
  const loose = { ...owned, line: 3, title: 'Share the checks', ownerPersonId: null, due: null };
  expect((await suggestTaskFromLine(db, rig.ana, loose, write())).ok).toBe(true);
  const decision = { ...line(meeting, 3), command: 'capture_line_as_decision' as const };
  expect((await captureLineAsDecision(db, rig.ana, decision, write())).ok).toBe(true);
}

async function seedLinks(db: Database, rig: Rig, meeting: SeededMeeting, entityId: string) {
  const base = {
    meetingPageId: meeting.meetingPageId,
    entityPageId: entityId,
    proposedBy: 'agent:correlator',
    engine: 'claude',
    model: 'model',
    traceId: randomUUID(),
  };
  await proposeLink(db, {
    ...base,
    id: randomUUID(),
    confidenceBp: 9100,
    why: 'The transcript names the Ruth project twice.',
    state: 'applied',
    requestId: randomUUID(),
  });
  const other = await seedEntity(db, 'project', 'Ruth audio');
  await proposeLink(db, {
    ...base,
    id: randomUUID(),
    entityPageId: other,
    confidenceBp: 6000,
    why: 'Audio is mentioned once.',
    state: 'pending',
    requestId: randomUUID(),
  });
  expect(rig.ana.kind).toBe('person');
}

async function meetingWorld(db: Database): Promise<World> {
  const rig = await rigOf(db);
  const meeting = await seedMeeting(db, rig.ana, [rig.ben]);
  const bucket = recordingBucket();
  const bytes = Uint8Array.from([1, 2, 3]);
  const recordingId = await seedStoredRecording(db, meeting.meetingPageId, bucket, bytes);
  await seedTasks(db, rig, meeting);
  const entityId = await seedEntity(db, 'project', 'Ruth translation');
  await seedLinks(db, rig, meeting, entityId);
  return { rig, meeting, recordingId, entityId };
}

async function pageAs(db: Database, actor: Principal, world: World) {
  const html = await getHtml(db, emailOf(actor), `/pages/${world.meeting.meetingPageId}`);
  expect(html.status).toBe(200);
  return { html: html.text, document: new JSDOM(html.text).window.document };
}

function textOf(element: Element | null | undefined): string {
  return (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function section(document: Document, name: string): Element | null {
  return document.querySelector(`[data-meeting-section="${name}"]`);
}

async function showsTheAssembledMeeting(db: Database): Promise<void> {
  const world = await meetingWorld(db);
  const { html, document } = await pageAs(db, world.rig.ben, world);
  expect(await screenProblems(html)).toEqual([]);
  expect(textOf(document.querySelector('[data-page-body]'))).toContain('Agenda');
  const rail = textOf(document.querySelector('[data-meeting-facts]'));
  expect(rail).toContain('2026-11-20');
  expect(rail).toContain('From Google Calendar');
  expect(rail).toContain('Ana Lima');
  expect(textOf(section(document, 'attendees'))).toContain('Ben Okafor');
  const recording = `/meetings/${world.meeting.meetingPageId}/recordings/${world.recordingId}`;
  expect(section(document, 'recording')?.querySelector(`a[href="${recording}"]`)).not.toBeNull();
  const transcript = `a[href="/pages/${world.meeting.transcriptPageId}"]`;
  expect(section(document, 'recording')?.querySelector(transcript)).not.toBeNull();
  const decisions = section(document, 'decisions');
  expect(textOf(decisions)).toContain('The Ruth translation checks look good.');
  const lineLink = `/pages/${world.meeting.transcriptPageId}?line=3#line-3`;
  expect(decisions?.querySelector(`a[href="${lineLink}"]`)).not.toBeNull();
  const tasks = textOf(section(document, 'suggested'));
  expect(tasks).toContain('Send the Ruth budget');
  expect(tasks).toContain('2026-11-27');
  const links = section(document, 'links');
  expect(textOf(links)).toContain('Ruth translation');
  expect(textOf(links)).toContain('The transcript names the Ruth project twice.');
  expect(links?.querySelector('a[href="/meetings/links"]')?.textContent).toContain(
    'Review 1 proposed link',
  );
}

function confirmForms(document: Document): Element[] {
  return [...document.querySelectorAll('form[data-command="confirm_task"]')];
}

async function confirmShowsOnlyToAConfirmer(db: Database): Promise<void> {
  const world = await meetingWorld(db);
  const ben = (await pageAs(db, world.rig.ben, world)).document;
  expect(confirmForms(ben)).toHaveLength(1);
  expect(textOf(ben.querySelector('[data-meeting-band]'))).toContain(
    '1 suggested task waits for you',
  );
  const confirm = ben.querySelector(
    'form[data-command="confirm_task"] button[value="confirm_task"]',
  );
  expect(confirm?.getAttribute('class')).toContain('bg-human-soft');
  const ana = (await pageAs(db, world.rig.ana, world)).document;
  expect(confirmForms(ana)).toHaveLength(2);
  const ada = (await pageAs(db, world.rig.ada, world)).document;
  expect(confirmForms(ada)).toHaveLength(0);
  expect(ada.querySelector('[data-meeting-band]')).toBeNull();
  expect(textOf(section(ada, 'suggested'))).toContain(
    'Only Ben Okafor or the organizer can confirm this.',
  );
  const assign = ada.querySelectorAll('form[data-command="set_property"]');
  expect(assign).toHaveLength(1);
  expect(assign[0]?.querySelector('input[name="value.0"]')?.getAttribute('value')).toBe(
    idOf(world.rig.ada),
  );
  const vic = (await pageAs(db, world.rig.vic, world)).document;
  expect(confirmForms(vic)).toHaveLength(0);
  expect(vic.querySelectorAll('form[data-command="set_property"]')).toHaveLength(0);
  expect(vic.querySelector('form[data-command="undo_meeting_link"]')).toBeNull();
  expect(ana.querySelector('form[data-command="undo_meeting_link"]')).not.toBeNull();
  expect(ana.querySelector('form[data-command="request_meeting_assist"]')).not.toBeNull();
}

describe.skipIf(!testServer)('#254 the meeting page', () => {
  it('CM-18 the meeting page shows agenda, calendar facts with provenance, attendees, recording, transcript, decisions and tasks', () =>
    withAppDatabase(showsTheAssembledMeeting));

  it('confirm controls show only to a permitted confirmer, with the hint to others', () =>
    withAppDatabase(confirmShowsOnlyToAConfirmer));
});
