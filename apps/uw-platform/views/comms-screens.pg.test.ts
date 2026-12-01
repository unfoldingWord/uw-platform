import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import type { Database } from '@uw/db/client';
import { commsClock, commsWorld, zulipEnv, type CommsWorld } from '../testing/comms-screens.ts';
import { seedUnmatchedRecording } from '../comms/lists/testing/seed.ts';
import { personWith } from '../testing/collections.ts';
import { emailOf } from '../testing/meetings-rig.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { screenProblems } from '../testing/screen-checks.ts';
import { getHtml, getHtmlWithEnv, type Html } from '../testing/views.ts';

function documentOf(html: Html): Document {
  return new JSDOM(html.text).window.document;
}

function mainText(html: Html): string {
  return documentOf(html).querySelector('main')?.textContent ?? '';
}

async function seen(db: Database, email: string, path: string, env = {}): Promise<Html> {
  const html = await getHtmlWithEnv(db, email, path, env, commsClock);
  expect(html.status, path).toBe(200);
  expect(await screenProblems(html.text), path).toEqual([]);
  return html;
}

async function meetingsListShowsEachMeeting(db: Database): Promise<void> {
  const world = await commsWorld(db);
  const html = await seen(db, emailOf(world.ana), '/meetings');
  const text = mainText(html);
  expect(text).toContain('Ruth translation sync');
  expect(text).toContain('80-89');
  expect(text).toContain('Transcript');
  expect(text).toContain('1 suggested task');
  expect(text).toContain('Not linked to anything');
  expect(text).toContain('Calendar is not set up');
  const tabs = [...documentOf(html).querySelectorAll('header nav a, nav[aria-label] a')].map(
    (anchor) => anchor.getAttribute('href'),
  );
  expect(tabs).toContain('/meetings/links');
  const mine = await seen(db, emailOf(world.ben), '/meetings?mine=1');
  expect(mainText(mine)).toContain('No meetings to show');
}

async function meetingsListIsEmptyForAStranger(db: Database): Promise<void> {
  const world = await commsWorld(db);
  const outside = await getHtml(db, emailOf(world.vic), '/meetings?area=10-19', {}, commsClock);
  expect(outside.status).toBe(200);
  expect(mainText(outside)).toContain('No meetings to show');
  const month = await seen(db, emailOf(world.ana), '/meetings?view=month&month=2026-11');
  expect(mainText(month)).toContain('Ruth translation sync');
}

async function newMeetingOffersTheCalendarOnlyWhenSetUp(db: Database): Promise<void> {
  const world = await commsWorld(db);
  const off = await seen(db, emailOf(world.ana), '/meetings/new');
  expect(mainText(off)).toContain('Calendar is not set up for 80-89');
  const form = documentOf(off).querySelector('form[data-command="create_meeting"]');
  expect(form?.getAttribute('data-endpoint')).toBe('/api/comms/commands');
  expect(form?.querySelector('[name="calendarSourceId"]')).toBeNull();
  const viewer = await seen(db, emailOf(world.vic), '/meetings/new');
  expect(mainText(viewer)).toContain('You can create a meeting only in an area you edit');
}

async function linksListPendingSuggestions(db: Database): Promise<void> {
  const world = await commsWorld(db);
  const list = await seen(db, emailOf(world.ana), '/meetings/links');
  expect(mainText(list)).toContain('Key terms');
  expect(mainText(list)).toContain('Likely');
  const peek = await seen(db, emailOf(world.ana), `/meetings/links?peek=${world.suggestionId}`);
  const panel = documentOf(peek).querySelector('aside[data-peek]');
  expect(panel?.textContent).toContain('Ruth checks');
  expect(panel?.textContent).toContain('72%');
  const decide = documentOf(peek).querySelector('form[data-command="decide_link_suggestion"]');
  expect(decide?.querySelector('[name="suggestionId"]')?.getAttribute('value')).toBe(
    world.suggestionId,
  );
  const viewer = await seen(db, emailOf(world.vic), `/meetings/links?peek=${world.suggestionId}`);
  expect(documentOf(viewer).querySelector('aside[data-peek]')?.textContent).toContain(
    'You need edit on 80-89',
  );
}

async function settingsShowServicesCalendarsAndRecordings(db: Database): Promise<void> {
  const world: CommsWorld = await commsWorld(db);
  const anasOwn = `hosted by ${emailOf(world.ana)}`;
  await seedUnmatchedRecording(db, commsClock.now(), emailOf(world.ana).toUpperCase());
  const html = await seen(db, emailOf(world.ada), '/meetings/settings', zulipEnv);
  const text = mainText(html);
  expect(text).toContain('Zulip');
  expect(text).toContain('Set up');
  expect(text).toContain('Google Calendar');
  expect(text).toContain('Not set up');
  expect(text).toContain('Team calendar');
  expect(text).toContain('tech-slr');
  expect(text).not.toContain('host@example.org');
  expect(text.toLowerCase()).not.toContain(anasOwn.toLowerCase());
  const olu = await personWith(db, 'olu', [{ role: 'admin', area: null }]);
  const org = await seen(db, emailOf(olu), '/meetings/settings', zulipEnv);
  expect(mainText(org)).toContain('host@example.org');
  expect(documentOf(org).querySelector('form[data-command="attach_recording"]')).not.toBeNull();
  const editor = await seen(db, emailOf(world.ana), '/meetings/settings', zulipEnv);
  expect(mainText(editor)).not.toContain('host@example.org');
  expect(mainText(editor).toLowerCase()).toContain(anasOwn.toLowerCase());
  expect(documentOf(editor).querySelector('form[data-command="attach_recording"]')).not.toBeNull();
  expect(documentOf(editor).querySelector('form[data-command="unwatch_calendar"]')).toBeNull();
}

describe.skipIf(!testServer)('#254 Comms screens', () => {
  it('the meetings list shows each meeting with area, chips, suggested count and the unlinked flag, and Mine narrows it', () =>
    withAppDatabase(meetingsListShowsEachMeeting));
  it('the meetings list is empty outside readable areas and the month view shows the meeting', () =>
    withAppDatabase(meetingsListIsEmptyForAStranger));
  it('new meeting offers the calendar only when it is set up, and a viewer is told why they cannot create', () =>
    withAppDatabase(newMeetingOffersTheCalendarOnlyWhenSetUp));
  it('links lists pending suggestions with the why in the panel, and refuses a viewer in place', () =>
    withAppDatabase(linksListPendingSuggestions));
  it('settings shows services, watched calendars and the channel map, and unmatched recordings only to their Zoom host or an org admin', () =>
    withAppDatabase(settingsShowServicesCalendarsAndRecordings));
});
