import { jsx } from 'hono/jsx';
import { describe, expect, it } from 'vitest';
import { TaskCheck, TaskMark } from './task-check.tsx';

describe('the task mark a reader sees', () => {
  it('is as large as the check a writer sees beside a title', async () => {
    const mark = await jsx(TaskMark, { done: false, large: true }).toString();
    const check = await jsx(TaskCheck, { done: false, large: true, label: 'Done' }).toString();
    expect(mark).toContain('size-size-5');
    expect(check).toContain('size-size-5');
  });
});
