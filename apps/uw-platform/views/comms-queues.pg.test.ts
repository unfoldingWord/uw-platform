import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import type { Database } from '@uw/db/client';
import { commsClock, commsWorld, zulipEnv } from '../testing/comms-screens.ts';
import { emailOf } from '../testing/meetings-rig.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { screenProblems } from '../testing/screen-checks.ts';
import { getHtmlWithEnv, type Html } from '../testing/views.ts';

function documentOf(html: Html): Document {
  return new JSDOM(html.text).window.document;
}

function mainOf(html: Html): Element | null {
  return documentOf(html).querySelector('main');
}

async function seen(db: Database, email: string, path: string, env = {}): Promise<Html> {
  const html = await getHtmlWithEnv(db, email, path, env, commsClock);
  expect(html.status, path).toBe(200);
  expect(await screenProblems(html.text), path).toEqual([]);
  return html;
}

function confirmFor(html: Html, taskId: string): Element | null {
  return (
    [...documentOf(html).querySelectorAll('form[data-command="confirm_task"]')].find(
      (form) => form.querySelector('[name="taskId"]')?.getAttribute('value') === taskId,
    ) ?? null
  );
}

async function confirmShowsOnlyToAPermittedConfirmer(db: Database): Promise<void> {
  const world = await commsWorld(db);
  const assignee = await seen(db, emailOf(world.ben), '/meetings/suggested');
  expect(confirmFor(assignee, world.assignedTaskId)).not.toBeNull();
  expect(mainOf(assignee)?.textContent).toContain('I will send the Ruth budget by Friday.');
  expect(mainOf(assignee)?.textContent).toContain('line 2');
  const organizer = await seen(db, emailOf(world.ana), '/meetings/suggested');
  expect(confirmFor(organizer, world.assignedTaskId)).not.toBeNull();
  expect(mainOf(organizer)?.textContent).toContain('You organized this meeting');
  const admin = await seen(db, emailOf(world.ada), '/meetings/suggested');
  expect(confirmFor(admin, world.assignedTaskId)).toBeNull();
  expect(mainOf(admin)?.textContent).toContain('Share the style guide');
  expect(mainOf(admin)?.textContent).toContain('Assign yourself');
  expect(mainOf(admin)?.textContent).toContain('only when its owner, or the meeting');
  const viewer = await seen(db, emailOf(world.vic), '/meetings/suggested');
  expect(confirmFor(viewer, world.assignedTaskId)).toBeNull();
  expect(mainOf(viewer)?.textContent).toContain('No suggested tasks wait for you.');
}

async function intakeListsSuggestedPages(db: Database): Promise<void> {
  const world = await commsWorld(db);
  const html = await seen(db, emailOf(world.ana), '/meetings/intake');
  expect(mainOf(html)?.textContent).toContain('Audio versions of the Ruth notes');
  expect(mainOf(html)?.textContent).toContain('Idea');
  expect(mainOf(html)?.textContent).toContain('filed in chat');
  const requests = await seen(db, emailOf(world.ana), '/meetings/intake?kind=request');
  expect(mainOf(requests)?.textContent).toContain('Nothing waits in intake');
  const peek = await seen(db, emailOf(world.ana), `/meetings/intake?peek=${world.intakePageId}`);
  const panel = documentOf(peek).querySelector('aside[data-peek]');
  expect(panel?.textContent).toContain('Partners asked for audio.');
  expect(panel?.textContent).toContain('Key terms');
  expect(
    panel?.querySelector(`form[action="/pages/${world.intakePageId}/confirm"]`),
  ).not.toBeNull();
}

async function channelsShowsNamesOnlyToAreaAdmins(db: Database): Promise<void> {
  const world = await commsWorld(db);
  const admin = await seen(db, emailOf(world.ada), `/meetings/channels?peek=80-89`, zulipEnv);
  expect(mainOf(admin)?.textContent).toContain('2 differences');
  const panel = documentOf(admin).querySelector('aside[data-peek]');
  expect(panel?.textContent).toContain('Vic Mensah');
  expect(panel?.textContent).toContain('former.volunteer@example.org');
  expect(panel?.querySelector('form[data-command="check_channel_now"]')).not.toBeNull();
  const editor = await seen(db, emailOf(world.ana), `/meetings/channels?peek=80-89`, zulipEnv);
  expect(mainOf(editor)?.textContent).toContain('2 differences');
  expect(editor.text).not.toContain('Vic Mensah');
  expect(editor.text).not.toContain('former.volunteer@example.org');
  expect(documentOf(editor).querySelector('form[data-command="check_channel_now"]')).toBeNull();
}

async function homeShowsSuggestedTasksForYou(db: Database): Promise<void> {
  const world = await commsWorld(db);
  const html = await seen(db, emailOf(world.ben), '/');
  const figure = [...documentOf(html).querySelectorAll('a')].find(
    (anchor) => anchor.getAttribute('href') === '/meetings/suggested',
  );
  expect(figure?.textContent).toContain('Suggested tasks for you');
  expect(figure?.textContent).toContain('1');
}

async function healthShowsCountsOnly(db: Database): Promise<void> {
  const world = await commsWorld(db);
  const html = await seen(db, emailOf(world.ada), '/health', zulipEnv);
  const text = mainOf(html)?.textContent ?? '';
  expect(text).toContain('Zulip channels');
  expect(text).toContain('2 differences in 1 area');
  expect(text).toContain('Calendar sync');
  expect(html.text).not.toContain('former.volunteer@example.org');
  expect(html.text).not.toContain('Vic Mensah');
}

describe.skipIf(!testServer)('#254 Comms queues, home and health', () => {
  it('confirm controls show only to a permitted confirmer, with the hint to others', () =>
    withAppDatabase(confirmShowsOnlyToAPermittedConfirmer));
  it('intake lists suggested intake pages by kind, with confirm in the panel', () =>
    withAppDatabase(intakeListsSuggestedPages));
  it('channels shows names only to area admins', () =>
    withAppDatabase(channelsShowsNamesOnlyToAreaAdmins));
  it('home shows a figure for suggested tasks, linking to the queue', () =>
    withAppDatabase(homeShowsSuggestedTasksForYou));
  it('health zulip_channels shows counts only', () => withAppDatabase(healthShowsCountsOnly));
});
