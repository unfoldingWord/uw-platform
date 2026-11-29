import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { wireTaskFiles } from './task-files.ts';

const TASK = '00000000-0000-4000-8000-000000000001';
const FILE = '00000000-0000-4000-8000-000000000002';

const markup = `<div data-task-files="${TASK}">
  <ul><li><a href="/api/collections/tasks/files/${FILE}">Runbook.pdf</a>
    <button data-task-file-remove="${FILE}" aria-label="Remove Runbook.pdf" data-needs-script hidden>Remove</button></li></ul>
  <label data-needs-script hidden>Add a file <input type="file" data-task-file-input></label>
  <p data-task-files-status role="status"></p>
</div>`;

type Sent = { url: string; method: string };

function rig(answer: 'accepted' | 'error', confirmed = true) {
  const dom = new JSDOM(`<!DOCTYPE html><body>${markup}</body>`);
  const { document } = dom.window;
  const sent: Sent[] = [];
  let refreshed = 0;
  const reply =
    answer === 'accepted' ? { status: answer } : { status: answer, reason: 'not_permitted' };
  wireTaskFiles(document, {
    fetch: async (url, init) => {
      sent.push({ url: String(url), method: String(init?.method) });
      return new Response(JSON.stringify(reply), { status: answer === 'accepted' ? 200 : 403 });
    },
    uuid: () => '00000000-0000-4000-8000-0000000000aa',
    confirm: () => confirmed,
    afterAccepted: () => {
      refreshed += 1;
    },
  });
  return { dom, document, sent, refreshed: () => refreshed };
}

async function settled(): Promise<void> {
  for (let turn = 0; turn < 4; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

function status(document: Document): string {
  return document.querySelector('[data-task-files-status]')?.textContent ?? '';
}

describe('adding and removing a task’s files', () => {
  it('shows the controls that need script once it runs', () => {
    const { document } = rig('accepted');
    expect(document.querySelectorAll('[data-needs-script][hidden]')).toHaveLength(0);
  });

  it('removes a file after the person confirms, then refreshes', async () => {
    const world = rig('accepted');
    world.document.querySelector('button')?.click();
    await settled();
    expect(world.sent).toEqual([
      { url: `/api/collections/tasks/rows/${TASK}/files/${FILE}`, method: 'DELETE' },
    ]);
    expect(status(world.document)).toBe('Removed');
    expect(world.refreshed()).toBe(1);
  });

  it('sends nothing when the person does not confirm, and says why a refusal failed', async () => {
    const kept = rig('accepted', false);
    kept.document.querySelector('button')?.click();
    await settled();
    expect(kept.sent).toEqual([]);
    const refused = rig('error');
    refused.document.querySelector('button')?.click();
    await settled();
    expect(status(refused.document)).toBe('Not removed: you cannot change this task.');
    expect(refused.refreshed()).toBe(0);
  });
});
