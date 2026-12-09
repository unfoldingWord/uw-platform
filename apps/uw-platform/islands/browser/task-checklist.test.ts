import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { NEEDS_CONNECTION_TEXT } from './command-form.ts';
import { wireTaskChecklist } from './task-checklist.ts';

const TASK = '00000000-0000-4000-8000-000000000001';

const REVISION = 'b'.repeat(64);

const markup = `<div data-task-checklist="${TASK}" data-task-revision="${REVISION}">
  <ul>
    <li><input type="checkbox" data-task-item="0" checked disabled> one</li>
    <li><input type="checkbox" data-task-item="1" disabled> two</li>
  </ul>
  <p data-task-checklist-outcome role="status"></p>
</div>
<ul><li><input id="other" type="checkbox" disabled> not a task list</li></ul>`;

type Sent = { url: string; body: Record<string, unknown> };

type Reply = { readonly status: number; readonly body: Record<string, unknown> };

const replies: Readonly<Record<string, Reply>> = {
  accepted: { status: 200, body: { status: 'accepted' } },
  error: { status: 409, body: { status: 'error', reason: 'not_permitted' } },
  stale: { status: 409, body: { status: 'error', reason: 'stale_version' } },
  queued: { status: 202, body: { status: 'queued', requestId: TASK } },
  offline: { status: 503, body: { status: 'needs_connection' } },
};

function rig(status: keyof typeof replies, hold?: Promise<void>) {
  const dom = new JSDOM(`<!DOCTYPE html><body>${markup}</body>`);
  const { document } = dom.window;
  const sent: Sent[] = [];
  let refreshed = 0;
  const reply = replies[status] ?? replies['error'];
  wireTaskChecklist(document, {
    fetch: async (url, init) => {
      sent.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      await hold;
      return new Response(JSON.stringify(reply?.body), { status: reply?.status ?? 500 });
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

async function keepsPendingBoxDisabled(): Promise<void> {
  let release = (): void => undefined;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const world = rig('accepted', hold);
  const box = world.document.querySelector('[data-task-item="1"]') as HTMLInputElement;
  box.checked = true;
  box.dispatchEvent(new world.dom.window.Event('change', { bubbles: true }));
  world.document.body.append(world.document.createElement('p'));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(box.disabled).toBe(true);
  release();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(box.disabled).toBe(false);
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
    expect(world.sent[0]?.body).toMatchObject({
      taskId: TASK,
      item: 1,
      checked: true,
      revision: REVISION,
    });
    expect(world.refreshed()).toBe(1);
  });

  it('puts the box back and says why when the save is refused', async () => {
    const world = rig('error');
    const box = world.document.querySelector('[data-task-item="0"]') as HTMLInputElement;
    await tick(world.dom, box);
    expect(box.checked).toBe(true);
    expect(world.document.querySelector('[data-task-checklist-outcome]')?.textContent).toBe(
      'Not permitted',
    );
    expect(world.refreshed()).toBe(0);
  });

  it('shows the current list when someone changed it after it was shown', async () => {
    const world = rig('stale');
    const box = world.document.querySelector('[data-task-item="1"]') as HTMLInputElement;
    await tick(world.dom, box);
    expect(box.checked).toBe(false);
    expect(world.document.querySelector('[data-task-checklist-outcome]')?.textContent).toContain(
      'Someone changed this checklist',
    );
    expect(world.refreshed()).toBe(1);
  });

  it(
    'keeps a box disabled while its save is pending, whatever else changes on the page',
    keepsPendingBoxDisabled,
  );
});

describe('OF ticking a checklist item while offline', () => {
  it('keeps the tick, says it is saved on this device and does not refresh', async () => {
    const world = rig('queued');
    const box = world.document.querySelector('[data-task-item="1"]') as HTMLInputElement;
    await tick(world.dom, box);
    expect(box.checked).toBe(true);
    expect(world.document.querySelector('[data-task-checklist-outcome]')?.textContent).toBe(
      'Saved on this device. It is sent when you are back online.',
    );
    expect(world.refreshed()).toBe(0);
  });

  it('puts the box back and says a connection is needed when this device could not keep it', async () => {
    const world = rig('offline');
    const box = world.document.querySelector('[data-task-item="1"]') as HTMLInputElement;
    await tick(world.dom, box);
    expect(box.checked).toBe(false);
    expect(world.document.querySelector('[data-task-checklist-outcome]')?.textContent).toBe(
      NEEDS_CONNECTION_TEXT,
    );
    expect(world.refreshed()).toBe(0);
  });
});
