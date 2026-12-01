import { randomUUID } from 'node:crypto';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import type { Principal } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { setTranscriptSpeakers } from '../pages/transcript-pages.ts';
import { seedMeeting, type SeededMeeting } from '../testing/assist-rig.ts';
import { emailOf, idOf, rigOf, type Rig } from '../testing/meetings-rig.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { screenProblems } from '../testing/screen-checks.ts';
import { getHtml } from '../testing/views.ts';

type World = { readonly rig: Rig; readonly meeting: SeededMeeting };

async function transcriptWorld(db: Database): Promise<World> {
  const rig = await rigOf(db);
  const meeting = await seedMeeting(db, rig.ana, [rig.ben]);
  const speakers = [
    { label: 'Ana Lima', personId: idOf(rig.ana) },
    { label: 'Ben Okafor', personId: null },
  ];
  const saved = await setTranscriptSpeakers(
    db,
    rig.ana,
    { pageId: meeting.transcriptPageId, requestId: randomUUID(), speakers },
    { traceId: randomUUID(), at: new Date() },
  );
  expect(saved.ok).toBe(true);
  return { rig, meeting };
}

async function documentAs(db: Database, actor: Principal, path: string) {
  const html = await getHtml(db, emailOf(actor), path);
  return { status: html.status, html: html.text, document: new JSDOM(html.text).window.document };
}

function textOf(element: Element | null | undefined): string {
  return (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

async function hasNoEditAction(db: Database): Promise<void> {
  const world = await transcriptWorld(db);
  const path = `/pages/${world.meeting.transcriptPageId}`;
  const shown = await documentAs(db, world.rig.ana, path);
  expect(shown.status).toBe(200);
  expect(await screenProblems(shown.html)).toEqual([]);
  const { document } = shown;
  expect(document.querySelector(`a[href^="${path}/edit"]`)).toBeNull();
  expect(textOf(document.querySelector('[data-transcript-fixed]'))).toBe(
    'This transcript is the record Zoom produced and cannot be edited.',
  );
  const lines = [...document.querySelectorAll('[data-transcript-line]')];
  expect(lines.map((line) => line.id)).toEqual(['line-1', 'line-2', 'line-3']);
  expect(textOf(lines[1])).toContain('I will send the Ruth budget by Friday.');
  expect(lines[0]?.querySelector('a[href="#line-1"]')).not.toBeNull();
  const rail = textOf(document.querySelector('[data-transcript-facts]'));
  expect(rail).toContain('Ruth translation sync');
  expect(rail).toContain('1 h 0 min');
  expect(
    document
      .querySelector('form[data-command="map_speaker"] input[name="label"]')
      ?.getAttribute('value'),
  ).toBe('Ben Okafor');
  expect(document.querySelector('form[data-command="suggest_task_from_line"]')).toBeNull();
  const edit = await documentAs(db, world.rig.ana, `${path}/edit`);
  expect(edit.document.querySelector('form textarea[name="bodyMd"]')).toBeNull();
}

async function lineActionsForEditorsOnly(db: Database): Promise<void> {
  const world = await transcriptWorld(db);
  const path = `/pages/${world.meeting.transcriptPageId}?line=2`;
  const editor = (await documentAs(db, world.rig.ben, path)).document;
  const chosen = editor.getElementById('line-2');
  expect(chosen?.getAttribute('data-chosen')).toBe('');
  expect(chosen?.querySelector('form[data-command="suggest_task_from_line"]')).not.toBeNull();
  expect(chosen?.querySelector('form[data-command="capture_line_as_decision"]')).not.toBeNull();
  expect(editor.querySelectorAll('form[data-command="suggest_task_from_line"]')).toHaveLength(1);
  const viewer = (await documentAs(db, world.rig.vic, path)).document;
  expect(viewer.querySelector('form[data-command="suggest_task_from_line"]')).toBeNull();
  expect(viewer.querySelector('form[data-command="map_speaker"]')).toBeNull();
  expect(viewer.getElementById('line-2')).not.toBeNull();
}

describe.skipIf(!testServer)('#254 the transcript page', () => {
  it('the transcript page has no edit action', () => withAppDatabase(hasNoEditAction));

  it('line actions show for editors on the chosen line only', () =>
    withAppDatabase(lineActionsForEditorsOnly));
});
