import { describe, expect, it } from 'vitest';
import { planOf, taskValue } from './conflict.ts';
import { memoryStore } from './memory-store.ts';
import { entry, idOf, task } from './testing/rows.ts';

const taskId = idOf(2);

function setProperty(property: string, value: string, baseValue: string) {
  const id = idOf(0x3001);
  return entry(1, {
    id,
    endpoint: '/api/collections/commands',
    command: 'set_property',
    body: {
      command: 'set_property',
      requestId: id,
      collection: 'tasks',
      rowId: taskId,
      property,
      value,
    },
    base: { kind: 'task_property', taskId, property, value: baseValue },
  });
}

describe('the plan for an outbox entry', () => {
  it('reads a task property by its collection key, mapping area and project to their fields', () => {
    const row = task(2, { jdArea: '20-29', pageId: idOf(7), priority: 'high' });
    expect(taskValue(row, 'priority')).toBe('high');
    expect(taskValue(row, 'area')).toBe('20-29');
    expect(taskValue(row, 'project')).toBe(idOf(7));
    expect(taskValue(row, 'unknown_property')).toBeUndefined();
  });

  it('sends an entry with no base as it was recorded', async () => {
    expect(await planOf(memoryStore(), entry(1))).toEqual({ kind: 'send', body: entry(1).body });
  });

  it('sends a task property the replica does not hold with its base, and lets the server decide', async () => {
    const recorded = setProperty('status', 'done', 'open');
    expect(await planOf(memoryStore(), recorded)).toEqual({
      kind: 'send',
      body: { ...recorded.body, expectedValue: 'open' },
    });
  });

  it('holds a task property changed on both sides to different values', async () => {
    const store = memoryStore();
    await store.putRows('tasks', [task(2, { priority: 'low' })]);
    expect(await planOf(store, setProperty('priority', 'high', 'normal'))).toEqual({
      kind: 'hold',
      held: { reason: 'conflict', theirs: { value: 'low' } },
    });
  });
});
