import { describe, expect, it } from 'vitest';
import type { SyncCollection, SyncCollectionProperty } from '@uw/contracts';
import { memoryStore } from '@uw/sync-client/memory-store';
import { emptyMeta, type ReplicaStore } from '@uw/sync-client/store';
import {
  category,
  entry,
  idOf,
  page,
  pageComment,
  person,
  personId,
  replicaId,
  task,
  taskComment,
} from '@uw/sync-client/testing/rows';
import type { OfflineConfig } from '../offline-config.ts';
import { documentOf, offlineScreenProblems } from '../testing/checks.ts';
import { offlineScreens, matchScreen } from './registry.ts';
import { renderOffline } from './render.tsx';

const now = new Date('2026-12-08T10:00:00.000Z');
const config: OfflineConfig = {
  appCssPath: '/assets/app-0123456789ab.css',
  islandsPath: '/assets/islands-0123456789ab.js',
  wordmarkPath: '/assets/w.png',
  markPath: '/assets/m.png',
  offline: true,
};
const tasksId = idOf(0x500);
const projectsId = idOf(0x501);
const peopleId = idOf(0x502);

function collectionRow(id: string, key: string, change: Partial<SyncCollection>): SyncCollection {
  return {
    id,
    key,
    name: key,
    jdArea: '10-19',
    rowSource: 'pages',
    pageType: null,
    description: '',
    ...change,
  };
}

function propertyRow(
  n: number,
  collectionId: string,
  key: string,
  type: SyncCollectionProperty['type'],
  config: Record<string, unknown> = {},
): SyncCollectionProperty {
  return {
    id: idOf(0x600 + n),
    collectionId,
    key,
    name: key.charAt(0).toUpperCase() + key.slice(1),
    type,
    position: n,
    definition: { key, config: { type, ...config } },
  };
}

const statusOptions = {
  options: [
    { id: 'open', name: 'To do' },
    { id: 'done', name: 'Complete' },
  ],
};

async function seeded(): Promise<ReplicaStore> {
  const store = memoryStore();
  await store.putMeta({
    ...emptyMeta,
    replicaId,
    cursor: 'c',
    person: { id: personId, name: 'Ana Ruiz' },
    held: ['10-19', '20-29'],
    lastSyncedAt: '2026-12-08T09:00:00.000Z',
  });
  await store.putRows('pages', [
    page(1, { frontmatter: { jd_category: '11' }, title: 'Field guide' }),
    page(2, {
      jdArea: '20-29',
      title: 'Risky body',
      bodyMd: '**Bold** text\n\n<script>alert(1)</script>\n\n<img src=x onerror="alert(2)">',
    }),
    page(3, {
      type: 'project',
      collectionId: projectsId,
      title: 'Bible app',
      frontmatter: { owner: 'Lee' },
    }),
  ]);
  await store.putRows('page_comments', [pageComment(10, idOf(1))]);
  await store.putRows('tasks', [
    task(20, { title: 'Translate Mark', assignees: [personId, idOf(0x30)], due: '2026-12-20' }),
  ]);
  await store.putRows('task_comments', [taskComment(21, idOf(20))]);
  await store.putRows('collections', [
    collectionRow(tasksId, 'tasks', { name: 'Tasks', rowSource: 'tasks', jdArea: '00-09' }),
    collectionRow(projectsId, 'projects', { name: 'Projects', pageType: 'project' }),
    collectionRow(peopleId, 'directory', { name: 'Directory', rowSource: 'people' }),
  ]);
  await store.putRows('collection_properties', [
    propertyRow(1, tasksId, 'title', 'title'),
    propertyRow(2, tasksId, 'status', 'status', statusOptions),
    propertyRow(3, tasksId, 'assignees', 'person'),
    propertyRow(4, tasksId, 'due', 'date'),
    propertyRow(5, projectsId, 'owner', 'text'),
  ]);
  await store.putRows('jd_categories', [category('11'), category('21'), category('31')]);
  await store.putRows('people', [person(0x30), { id: personId, name: 'Ana Ruiz' }]);
  return store;
}

async function shown(path: string, store?: ReplicaStore): Promise<string> {
  return renderOffline(new URL(`https://uw.example${path}`), {
    store: store ?? (await seeded()),
    now,
    config,
  });
}

describe('OF every offline screen is a registered page shape', () => {
  it('names each screen once, with a path pattern and one of the five shapes', () => {
    const names = offlineScreens.map((screen) => screen.name);
    expect(new Set(names).size).toBe(names.length);
    for (const screen of offlineScreens) {
      expect(['List', 'Document', 'Form', 'Board', 'Overview']).toContain(screen.shape);
      expect(screen.pattern.startsWith('/')).toBe(true);
    }
  });

  it.each([
    ['/', 'home', {}],
    ['/wiki', 'wiki', {}],
    [`/pages/${idOf(1)}`, 'page', { id: idOf(1) }],
    [`/pages/${idOf(1)}/edit`, 'page-edit', { id: idOf(1) }],
    ['/offline/new-page', 'new-page', {}],
    ['/collections', 'collections', {}],
    ['/collections/tasks', 'collection', { key: 'tasks' }],
    [`/collections/tasks/rows/${idOf(20)}`, 'row', { key: 'tasks', id: idOf(20) }],
    ['/offline/new-task', 'new-task', {}],
    ['/offline/reconnect', 'reconnect', {}],
    ['/gates', 'needs-connection', {}],
    ['/pages/x/y/z', 'needs-connection', {}],
  ])('%s is the %s screen', (path, name, params) => {
    const matched = matchScreen(path);
    expect(matched.screen.name).toBe(name);
    expect(Object.fromEntries(matched.params)).toEqual(params);
  });
});

const shapes: readonly (readonly [string, string])[] = [
  ['/', 'overview'],
  ['/wiki', 'list'],
  [`/pages/${idOf(1)}`, 'document'],
  [`/pages/${idOf(1)}/edit`, 'form'],
  ['/offline/new-page', 'form'],
  ['/collections', 'list'],
  ['/collections/tasks', 'list'],
  ['/collections/projects', 'list'],
  ['/collections/directory', 'list'],
  [`/collections/tasks/rows/${idOf(20)}`, 'document'],
  [`/collections/projects/rows/${idOf(3)}`, 'document'],
  ['/offline/new-task', 'form'],
  ['/offline/reconnect', 'list'],
  ['/gates', 'list'],
];

describe('OF the offline screens render in the shell, in light and dark, with names and focus', () => {
  it.each(shapes)('%s renders a %s with no problems', async (path, shape) => {
    const html = await shown(path);
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    const document = documentOf(html);
    expect(document.querySelector(`[data-shape="${shape}"]`), path).not.toBeNull();
    expect(document.querySelector('link[rel="stylesheet"]')?.getAttribute('href')).toBe(
      config.appCssPath,
    );
    expect(document.querySelector('script[type="module"]')?.getAttribute('src')).toBe(
      config.islandsPath,
    );
    expect(document.querySelector('[data-sync-status]')).not.toBeNull();
    expect(await offlineScreenProblems(html)).toEqual([]);
  });

  it('names the offline navigation and the person from the replica', async () => {
    const document = documentOf(await shown('/'));
    const labels = [...document.querySelectorAll('nav[aria-label="Main"] a')].map((link) =>
      link.textContent?.trim(),
    );
    expect(labels).toEqual(
      expect.arrayContaining(['Home', 'Pages', 'Tasks', 'Collections', 'Reconnect Review']),
    );
    expect(document.body.textContent).toContain('Ana Ruiz');
  });

  it('adds the navigation items a host gives after the offline ones', async () => {
    const html = await renderOffline(new URL('https://uw.example/'), {
      store: await seeded(),
      now,
      config,
      nav: [{ label: 'Settings', icon: 'laptop', href: '/desktop/settings' }],
    });
    const links = [...documentOf(html).querySelectorAll('nav[aria-label="Main"] a')];
    expect(links.at(-1)?.getAttribute('href')).toBe('/desktop/settings');
    expect(links.at(-1)?.textContent?.trim()).toBe('Settings');
  });
});

describe('OF the offline home', () => {
  it('shows the sync status, the held areas, the counts and the note that some screens need a connection', async () => {
    const store = await seeded();
    await store.putOutbox(entry(1));
    const text = documentOf(await shown('/', store)).body.textContent ?? '';
    expect(text).toContain('10-19');
    expect(text).toContain('20-29');
    expect(text).toContain('Some screens need a connection');
    expect(text).toMatch(/Pages\s*3/);
    expect(text).toMatch(/Waiting to send\s*1/);
    expect(text).toContain('Offline with 1 change waiting');
  });

  it('links every screen that works offline', async () => {
    const document = documentOf(await shown('/'));
    const links = [...document.querySelectorAll('main a[href]')].map((link) =>
      link.getAttribute('href'),
    );
    for (const path of [
      '/wiki',
      '/collections/tasks',
      '/collections',
      '/offline/new-page',
      '/offline/new-task',
      '/offline/reconnect',
    ]) {
      expect(links, path).toContain(path);
    }
  });
});

describe('OF the offline pages', () => {
  it('lists synced pages grouped by area, then category', async () => {
    const document = documentOf(await shown('/wiki'));
    const headings = [...document.querySelectorAll('h2, h3')].map((h) => h.textContent);
    expect(headings).toEqual(expect.arrayContaining(['10-19', '20-29', 'Category 11']));
    expect(document.querySelector(`a[href="/pages/${idOf(1)}"]`)?.textContent).toBe('Field guide');
  });

  it('renders a page body safely, never injecting raw HTML from it', async () => {
    const html = await shown(`/pages/${idOf(2)}`);
    const body = documentOf(html).querySelector('[data-page-body]');
    expect(body?.innerHTML).toContain('<strong>Bold</strong>');
    expect(body?.querySelector('script, img[onerror]')).toBeNull();
    expect(html).not.toContain('alert(1)');
    expect(html).not.toContain('onerror');
  });

  it('shows comments read only, an Edit offline link and a comment form recorded offline', async () => {
    const document = documentOf(await shown(`/pages/${idOf(1)}`));
    expect(document.body.textContent).toContain('Remark 10');
    expect(document.querySelector(`a[href="/pages/${idOf(1)}/edit"]`)?.textContent).toContain(
      'Edit offline',
    );
    const form = document.querySelector('form[data-offline-command="comment_page"]');
    expect(form?.getAttribute('data-endpoint')).toBe('/api/pages/commands');
    expect(form?.querySelector('input[name="pageId"]')?.getAttribute('value')).toBe(idOf(1));
    expect(form?.querySelector('textarea[name="bodyMd"]')).not.toBeNull();
  });
});

describe('OF the offline page forms', () => {
  it('edits a page in a plain markdown text area that records update_page', async () => {
    const document = documentOf(await shown(`/pages/${idOf(1)}/edit`));
    const form = document.querySelector('form[data-offline-command="update_page"]');
    expect(form?.querySelector('input[name="pageId"]')?.getAttribute('value')).toBe(idOf(1));
    expect(form?.querySelector('input[name="title"]')?.getAttribute('value')).toBe('Field guide');
    expect(form?.querySelector('textarea[name="bodyMd"]')?.textContent).toBe('Body 1');
    expect(form?.getAttribute('data-go')).toBe(`/pages/${idOf(1)}`);
  });

  it('offers a new page only in the categories of held areas, defaulting to the plain wiki type', async () => {
    const document = documentOf(await shown('/offline/new-page'));
    const form = document.querySelector('form[data-offline-command="create_page"]');
    const categories = [...(form?.querySelectorAll('select[name="category"] option') ?? [])].map(
      (option) => option.getAttribute('value'),
    );
    expect(categories).toEqual(['11', '21']);
    const type = form?.querySelector('select[name="type"] option[selected]');
    expect(type?.getAttribute('value')).toBe('knowledge');
    const types = [...(form?.querySelectorAll('select[name="type"] option') ?? [])].map((option) =>
      option.getAttribute('value'),
    );
    expect(types).not.toContain('project');
    expect(types).not.toContain('transcript');
  });

  it('offers no page type the server would refuse to create from an offline draft', async () => {
    const document = documentOf(await shown('/offline/new-page'));
    const types = [
      ...document.querySelectorAll(
        'form[data-offline-command="create_page"] select[name="type"] option',
      ),
    ].map((option) => option.getAttribute('value'));
    expect(types).toContain('knowledge');
    for (const refused of ['profile', 'charter', 'issue', 'plan', 'decision', 'policy']) {
      expect(types).not.toContain(refused);
    }
  });

  it('says a page that is not on this device needs a connection', async () => {
    const text = documentOf(await shown(`/pages/${idOf(99)}`)).body.textContent ?? '';
    expect(text).toContain('This page is not on this device');
  });
});

describe('OF the offline collections', () => {
  it('lists every row of a collection with its property columns, and says saved views need a connection', async () => {
    const document = documentOf(await shown('/collections/tasks'));
    const heads = [...document.querySelectorAll('th')].map((th) => th.textContent);
    expect(heads).toEqual(['Title', 'Status', 'Assignees', 'Due']);
    const text = document.body.textContent ?? '';
    expect(text).toContain('Translate Mark');
    expect(text).toContain('To do');
    expect(text).toContain('Ana Ruiz, Person 48');
    expect(text).toContain('Saved views need a connection');
    expect(document.querySelector('a[href="/offline/new-task"]')).not.toBeNull();
  });

  it('shows the pages of a page collection with their properties', async () => {
    const text = documentOf(await shown('/collections/projects')).body.textContent ?? '';
    expect(text).toContain('Bible app');
    expect(text).toContain('Lee');
  });

  it('says a people collection requires connectivity', async () => {
    const text = documentOf(await shown('/collections/directory')).body.textContent ?? '';
    expect(text).toContain('requires connectivity');
  });

  it('shows a task with its people by name, its comments and forms that record offline', async () => {
    const document = documentOf(await shown(`/collections/tasks/rows/${idOf(20)}`));
    const text = document.body.textContent ?? '';
    expect(text).toContain('Ana Ruiz');
    expect(text).toContain('Note 21');
    const edit = document.querySelector('form[data-offline-command="set_property"]');
    expect(edit?.querySelector('input[name="title"]')?.getAttribute('value')).toBe(
      'Translate Mark',
    );
    expect(
      edit?.querySelector('select[name="status"] option[selected]')?.getAttribute('value'),
    ).toBe('open');
    expect(edit?.querySelector('input[name="due"]')?.getAttribute('value')).toBe('2026-12-20');
    expect(document.querySelector('form[data-offline-command="comment_task"]')).not.toBeNull();
  });

  it('records a new task in a held area', async () => {
    const document = documentOf(await shown('/offline/new-task'));
    const form = document.querySelector('form[data-offline-command="create_row"]');
    const areas = [...(form?.querySelectorAll('select[name="jdArea"] option') ?? [])].map(
      (option) => option.getAttribute('value'),
    );
    expect(areas).toEqual(['10-19', '20-29']);
  });
});

describe('OF a new task form offers only fields this device is shown', () => {
  it('offers a description for a new task only where this device is shown task descriptions', async () => {
    const store = await seeded();
    const field = 'form[data-offline-command="create_row"] textarea[name="description"]';
    const before = documentOf(await shown('/offline/new-task', store));
    expect(before.querySelector(field)).toBeNull();
    await store.putRows('tasks', [task(22, { jdArea: '20-29' })]);
    const after = documentOf(await shown('/offline/new-task', store));
    expect(after.querySelector(field)).not.toBeNull();
  });
});

describe('OF the reconnect review', () => {
  it('lists what was sent and what waits, with a word diff and a proposal for a page conflict', async () => {
    const store = await seeded();
    const pageId = idOf(1);
    await store.putOutbox(
      entry(1, {
        command: 'update_page',
        body: { command: 'update_page', requestId: idOf(0x1001), pageId, bodyMd: 'my words here' },
        base: { kind: 'page_edit', pageId, version: 1, title: 'Field guide', bodyMd: 'words here' },
        state: 'held',
        held: {
          reason: 'conflict',
          theirs: { version: 2, title: 'Field guide', bodyMd: 'their words here' },
          proposal: 'my their words here',
        },
      }),
    );
    await store.putOutbox(entry(2, { state: 'held', held: { reason: 'not_permitted' } }));
    await store.putOutbox(entry(3, { state: 'sent' }));
    const document = documentOf(await shown('/offline/reconnect', store));
    expect(document.querySelector('ins')?.textContent).toContain('my');
    expect(document.querySelector('del')?.textContent).toContain('their');
    const save = document.querySelector('form[data-offline-command="save_version"]');
    expect(save?.querySelector('textarea[name="bodyMd"]')?.textContent).toBe('my their words here');
    expect(save?.getAttribute('data-go')).toBe('/offline/reconnect');
    expect(document.querySelectorAll('form[data-offline-command="discard_entry"]')).toHaveLength(2);
    expect(document.querySelectorAll('form[data-offline-command="retry_entry"]')).toHaveLength(1);
    const text = document.body.textContent ?? '';
    expect(text).toContain('Not permitted');
    expect(text).toContain('Sent');
  });
});

describe('OF any other path', () => {
  it('says the screen needs a connection and links what is available offline', async () => {
    const document = documentOf(await shown('/gates'));
    expect(document.body.textContent).toContain('This screen needs a connection');
    expect(document.querySelector('main a[href="/wiki"]')).not.toBeNull();
  });
});

describe('OF a page or task kept only to read offers no offline change', () => {
  async function readOnly(): Promise<ReplicaStore> {
    const store = await seeded();
    await store.putRows('pages', [page(7, { jdArea: '30-39', title: 'Kept to read' })]);
    await store.putRows('tasks', [task(27, { jdArea: '30-39', title: 'Kept task' })]);
    return store;
  }

  it('sends the edit of a page outside the held areas to the full platform', async () => {
    const store = await readOnly();
    const document = documentOf(await shown(`/pages/${idOf(7)}`, store));
    const text = document.body.textContent ?? '';
    expect(text).not.toContain('Edit offline');
    expect(text).toContain('Changes to it are made on the full platform.');
    expect(document.querySelector(`a[href="/pages/${idOf(7)}/edit"]`)?.textContent).toContain(
      'Edit on the full platform',
    );
    expect(document.querySelector('form[data-offline-command]')).toBeNull();
    const edit = documentOf(await shown(`/pages/${idOf(7)}/edit`, store));
    expect(edit.querySelector('form[data-offline-command]')).toBeNull();
    expect(edit.body.textContent).toContain('This page is changed on the full platform');
  });

  it('shows a task outside the held areas without forms that could not be kept', async () => {
    const document = documentOf(
      await shown(`/collections/tasks/rows/${idOf(27)}`, await readOnly()),
    );
    expect(document.body.textContent).toContain('Changes to it are made on the full platform.');
    expect(document.querySelector('form[data-offline-command]')).toBeNull();
  });
});
