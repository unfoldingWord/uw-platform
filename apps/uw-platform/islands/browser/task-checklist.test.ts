import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { wireTaskChecklist } from './task-checklist.ts';

const TASK = '00000000-0000-4000-8000-000000000001';

const markup = `<div data-task-checklist="${TASK}">
  <ul>
    <li><input type="checkbox" data-task-item="0" checked disabled> one</li>
    <li><input type="checkbox" data-task-item="1" disabled> two</li>
  </ul>
  <p data-task-checklist-outcome role="status"></p>
</div>
<ul><li><input id="other" type="checkbox" disabled> not a task list</li></ul>`;

type Sent = { url: string; body: Record<string, unknown> };

function rig(status: 'accepted' | 'error') {
  const dom = new JSDOM(`<!DOCTYPE html><body>${markup}</body>`);
  const { document } = dom.window;
  const sent: Sent[] = [];
  let refreshed = 0;
  const reply = status === 'accepted' ? { status } : { status, reason: 'stale_version' };
  wireTaskChecklist(document, {
    fetch: async (url, init) => {
      sent.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify(reply), { status: status === 'accepted' ? 200 : 409 });
    },
    uuid: () => '00000000-0000-4000-8000-0000000000aa',
    afterAccepted: () => {
      refreshed += 1;
    },
  });
  return { dom, document, sent, refreshed: () => refreshed };
}

async function tick(dom: JSDOM, box: HTMLInputElement): Promise<void> {
  box.checked = !box.checked;
  box.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('ticking a checklist item in a task description', () => {
  it('turns on only the checkboxes of a task checklist', () => {
    const { document } = rig('accepted');
    const boxes = [...document.querySelectorAll('[data-task-item]')] as HTMLInputElement[];
    expect(boxes.every((box) => !box.disabled)).toBe(true);
    expect((document.querySelector('#other') as HTMLInputElement).disabled).toBe(true);
  });

  it('sends the item, its new state and the task, then refreshes the page', async () => {
    const world = rig('accepted');
    const box = world.document.querySelector('[data-task-item="1"]') as HTMLInputElement;
    await tick(world.dom, box);
    expect(world.sent[0]?.url).toBe('/api/collections/commands/check_task_item');
    expect(world.sent[0]?.body).toMatchObject({ taskId: TASK, item: 1, checked: true });
    expect(world.refreshed()).toBe(1);
  });

  it('puts the box back and says why when the save is refused', async () => {
    const world = rig('error');
    const box = world.document.querySelector('[data-task-item="0"]') as HTMLInputElement;
    await tick(world.dom, box);
    expect(box.checked).toBe(true);
    expect(world.document.querySelector('[data-task-checklist-outcome]')?.textContent).toBe(
      'Stale version',
    );
    expect(world.refreshed()).toBe(0);
  });
});
