import {
  identitySchema,
  type JdArea,
  type OutboxEntry,
  type SyncCategory,
  type SyncCollection,
  type SyncCollectionProperty,
  type SyncPage,
  type SyncPageComment,
  type SyncPerson,
  type SyncTask,
  type SyncTaskComment,
} from '@uw/contracts';

export const personId = '00000000-0000-4000-8000-000000000009';
export const replicaId = '00000000-0000-4000-8000-00000000000b';
const author = identitySchema.parse(`human:${personId}`);
const at = '2026-12-08T09:00:00.000Z';

export function idOf(n: number): string {
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
}

export function page(n: number, change: Partial<SyncPage> = {}): SyncPage {
  return {
    id: idOf(n),
    type: 'knowledge',
    jdArea: '10-19',
    slug: `page-${n}`,
    title: `Page ${n}`,
    parentId: null,
    collectionId: null,
    frontmatter: {},
    bodyMd: `Body ${n}`,
    version: 1,
    status: 'active',
    updatedAt: at,
    ...change,
  };
}

export function task(n: number, change: Partial<SyncTask> = {}): SyncTask {
  return {
    id: idOf(n),
    jdArea: '10-19',
    title: `Task ${n}`,
    pageId: null,
    due: null,
    status: 'open',
    assignees: [personId],
    priority: 'normal',
    tags: [],
    description: '',
    createdAt: at,
    updatedAt: null,
    completedAt: null,
    ...change,
  };
}

export function taskComment(n: number, taskId: string): SyncTaskComment {
  return { id: idOf(n), taskId, author, bodyMd: `Note ${n}`, createdAt: at };
}

export function pageComment(n: number, pageId: string): SyncPageComment {
  return {
    id: idOf(n),
    pageId,
    author,
    bodyMd: `Remark ${n}`,
    quote: null,
    createdAt: at,
    resolvedAt: null,
  };
}

export function collection(n: number, jdArea: JdArea = '10-19'): SyncCollection {
  return {
    id: idOf(n),
    key: `list_${n}`,
    name: `List ${n}`,
    jdArea,
    rowSource: 'pages',
    pageType: 'knowledge',
    description: '',
  };
}

export function property(n: number, collectionId: string): SyncCollectionProperty {
  return {
    id: idOf(n),
    collectionId,
    key: `field_${n}`,
    name: `Field ${n}`,
    type: 'text',
    position: n,
    definition: { type: 'text' },
  };
}

export function category(code: string): SyncCategory {
  return { code, name: `Category ${code}`, updatedAt: at };
}

export function person(n: number): SyncPerson {
  return { id: idOf(n), name: `Person ${n}` };
}

export function entry(n: number, change: Partial<OutboxEntry> = {}): OutboxEntry {
  const id = idOf(0x1000 + n);
  return {
    id,
    endpoint: '/api/pages/commands',
    command: 'create_page',
    body: { command: 'create_page', requestId: id },
    base: { kind: 'none' },
    recordedAt: `2026-12-08T09:00:${String(n % 60).padStart(2, '0')}.000Z`,
    state: 'waiting',
    held: null,
    ...change,
  };
}

export function pageEdit(base: SyncPage, bodyMd: string): OutboxEntry {
  const id = idOf(0x2001);
  return {
    id,
    endpoint: '/api/pages/commands',
    command: 'update_page',
    body: {
      command: 'update_page',
      requestId: id,
      pageId: base.id,
      expectedVersion: base.version,
      slug: base.slug,
      title: base.title,
      parentId: base.parentId,
      frontmatter: {},
      bodyMd,
      status: base.status,
    },
    base: {
      kind: 'page_edit',
      pageId: base.id,
      version: base.version,
      title: base.title,
      bodyMd: base.bodyMd,
    },
    recordedAt: '2026-12-08T09:00:00.000Z',
    state: 'waiting',
    held: null,
  };
}
