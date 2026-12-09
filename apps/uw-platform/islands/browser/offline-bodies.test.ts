import { describe, expect, it } from 'vitest';
import { memoryStore } from '@uw/sync-client/memory-store';
import { idOf, page, task } from '@uw/sync-client/testing/rows';
import { offlineBodies, slugOf } from './offline-bodies.ts';

let next = 0;
const uuid = (): string => idOf(0x9000 + (next += 1));

async function seeded() {
  const store = memoryStore();
  await store.putRows('pages', [page(1, { version: 4, frontmatter: { owner: 'x' } })]);
  await store.putRows('tasks', [task(2, { due: '2027-01-02', description: 'Old' })]);
  return store;
}

const fieldsOf = (entries: Record<string, string>): ReadonlyMap<string, string> =>
  new Map(Object.entries(entries));

const taskSeen = JSON.stringify({
  title: 'Task 2',
  status: 'open',
  due: '2027-01-02',
  description: 'Old',
});

describe('OF an offline page form becomes the command the server takes', () => {
  it('edits a page against the version the form showed, keeping what the form does not show', async () => {
    const bodies = await offlineBodies(
      'update_page',
      fieldsOf({
        pageId: idOf(1),
        base: JSON.stringify({ version: 3, title: 'Page 1', bodyMd: 'Body 1' }),
        title: 'New title',
        bodyMd: 'New body',
      }),
      await seeded(),
      uuid,
    );
    expect(bodies).toEqual([
      expect.objectContaining({
        command: 'update_page',
        pageId: idOf(1),
        expectedVersion: 3,
        slug: 'page-1',
        parentId: null,
        frontmatter: { owner: 'x' },
        status: 'active',
        title: 'New title',
        bodyMd: 'New body',
      }),
    ]);
  });

  it('creates a draft knowledge page in the area of its category, with a slug from its title', async () => {
    const fields = fieldsOf({
      category: '12',
      type: 'knowledge',
      title: 'Field guide: Ünïcode & more',
      bodyMd: 'Hello',
    });
    const [body] = (await offlineBodies('create_page', fields, await seeded(), uuid)) ?? [];
    expect(body).toMatchObject({
      command: 'create_page',
      type: 'knowledge',
      jdArea: '10-19',
      slug: 'field-guide-unicode-more',
      status: 'draft',
      parentId: null,
      frontmatter: { jd_category: '12' },
    });
  });
});

describe('OF an offline page edit needs what the form showed', () => {
  it('refuses an edit of a page that is not on this device, or without the version it showed', async () => {
    const fields = fieldsOf({ pageId: idOf(7), title: 'T', bodyMd: '' });
    expect(await offlineBodies('update_page', fields, await seeded(), uuid)).toBeNull();
    const unseen = fieldsOf({ pageId: idOf(1), title: 'T', bodyMd: '' });
    expect(await offlineBodies('update_page', unseen, await seeded(), uuid)).toBeNull();
  });
});

describe('OF an offline page comment and slug', () => {
  it('comments on a page with no quoted passage', async () => {
    const fields = fieldsOf({ pageId: idOf(1), bodyMd: 'Looks right' });
    const [body] = (await offlineBodies('comment_page', fields, await seeded(), uuid)) ?? [];
    expect(body).toMatchObject({ command: 'comment_page', pageId: idOf(1), quote: null });
  });

  it('derives a slug that is never blank', () => {
    expect(slugOf('  --  ')).toBe('page');
    expect(slugOf('A'.repeat(300)).length).toBeLessThanOrEqual(120);
  });
});

describe('OF an offline task form becomes the commands the server takes', () => {
  it('sets each changed property once, on the tasks collection, and nothing for the rest', async () => {
    const fields = fieldsOf({
      rowId: idOf(2),
      base: taskSeen,
      title: 'Task 2',
      status: 'done',
      due: '',
      description: 'Old',
    });
    const bodies = await offlineBodies('set_property', fields, await seeded(), uuid);
    expect(bodies?.map((body) => [body['property'], body['value'], body['expectedValue']])).toEqual(
      [
        ['status', 'done', 'open'],
        ['due', null, '2027-01-02'],
      ],
    );
    expect(bodies?.[0]).toMatchObject({ collection: 'tasks', rowId: idOf(2) });
  });

  it('sends nothing when no property changed', async () => {
    const fields = fieldsOf({ rowId: idOf(2), base: taskSeen, title: 'Task 2' });
    expect(await offlineBodies('set_property', fields, await seeded(), uuid)).toEqual([]);
  });

  it('refuses a task form that does not carry the value it showed for a field', async () => {
    const fields = fieldsOf({ rowId: idOf(2), base: '{}', title: 'Changed' });
    expect(await offlineBodies('set_property', fields, await seeded(), uuid)).toBeNull();
  });

  it('creates a task in a held area with its description', async () => {
    const fields = fieldsOf({ jdArea: '20-29', title: 'Call', description: 'Soon' });
    const [body] = (await offlineBodies('create_row', fields, await seeded(), uuid)) ?? [];
    expect(body).toMatchObject({
      command: 'create_row',
      collection: 'tasks',
      jdArea: '20-29',
      title: 'Call',
      values: { description: 'Soon' },
    });
  });

  it('comments on a task', async () => {
    const fields = fieldsOf({ taskId: idOf(2), bodyMd: 'Done?' });
    const [body] = (await offlineBodies('comment_task', fields, await seeded(), uuid)) ?? [];
    expect(body).toMatchObject({ command: 'comment_task', taskId: idOf(2), bodyMd: 'Done?' });
  });
});
