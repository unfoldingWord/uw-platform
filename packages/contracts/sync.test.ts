import { describe, expect, it } from 'vitest';
import {
  decodeSyncCursor,
  encodeSyncCursor,
  syncCursorTextSchema,
  type SyncCursor,
} from './sync-cursor.ts';
import { outboxEntrySchema } from './sync-outbox.ts';
import {
  queuedOutcomeSchema,
  syncPullReplySchema,
  syncRowsSchema,
  syncTableSchema,
  syncTaskSchema,
} from './sync.ts';

const fresh: SyncCursor = { tx: '1024', seq: '0', boot: null };
const booting: SyncCursor = {
  tx: '18446744073709551615',
  seq: '9223372036854775807',
  boot: {
    areas: ['10-19', '80-89'],
    readable: true,
    source: 3,
    after: '2026-12-08T09:00:00Z|ab"c',
  },
};

describe('a sync cursor travels as opaque base64url JSON', () => {
  it.each([fresh, booting])('decodes what it encodes', (cursor) => {
    const text = encodeSyncCursor(cursor);
    expect(text).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeSyncCursor(text)).toEqual(cursor);
    expect(syncCursorTextSchema.safeParse(text).success).toBe(true);
  });

  it.each([
    ['an empty text', ''],
    ['text outside the alphabet', 'eyJ0eCI6IjEifQ=='],
    ['base64url that is not JSON', 'bm90IGpzb24'],
    ['JSON that is not a cursor', encodeSyncCursor(fresh).slice(0, -4)],
    ['a cursor with a junk tx', 'eyJ0eCI6Ii0xIiwic2VxIjoiMCIsImJvb3QiOm51bGx9'],
    ['a length no base64 has', 'abcde'],
    ['a non-canonical tail', `${encodeSyncCursor(fresh).slice(0, -1)}_`],
  ])('refuses %s', (_label, text) => {
    expect(decodeSyncCursor(text)).toBeNull();
    expect(syncCursorTextSchema.safeParse(text).success).toBe(false);
  });

  it('refuses a boot area that is not a JD area', () => {
    const text = encodeSyncCursor({
      ...fresh,
      boot: { areas: ['*all*'], readable: false, source: 0, after: null },
    } as unknown as SyncCursor);
    expect(decodeSyncCursor(text)).toBeNull();
  });
});

describe('a pull reply carries one row schema per sync table', () => {
  it('names exactly the sync tables as row keys', () => {
    expect(Object.keys(syncRowsSchema.shape).sort()).toEqual([...syncTableSchema.options].sort());
  });

  it('omits a withheld task property rather than sending it empty', () => {
    const task = {
      id: '00000000-0000-4000-8000-000000000001',
      jdArea: '10-19',
      title: 'Check the glossary',
      createdAt: '2026-12-01T09:00:00Z',
      updatedAt: null,
      completedAt: null,
    };
    expect(syncTaskSchema.safeParse(task).success).toBe(true);
  });

  it('refuses a delete for a table the sync path does not serve', () => {
    const reply = {
      status: 'ok',
      cursor: encodeSyncCursor(fresh),
      areas: [],
      purge: [],
      upserts: {},
      deletes: [{ table: 'ledger_entries', key: '00000000-0000-4000-8000-000000000001' }],
      more: false,
      syncedAt: '2026-12-08T09:00:00Z',
      maxOfflineDays: 30,
      cacheDays: 7,
    };
    expect(syncPullReplySchema.safeParse(reply).success).toBe(false);
  });

  it('refuses rows of a table the sync path does not serve', () => {
    expect(syncRowsSchema.safeParse({ ledger_entries: [] }).success).toBe(false);
  });
});

describe('an outbox entry replays with its original request id', () => {
  const entry = {
    id: '00000000-0000-4000-8000-0000000000a1',
    endpoint: '/api/pages/commands',
    command: 'update_page',
    body: { requestId: '00000000-0000-4000-8000-0000000000a1', title: 'Glossary' },
    base: { kind: 'none' },
    recordedAt: '2026-12-08T09:00:00Z',
    state: 'waiting',
    held: null,
  };

  it('keeps an entry whose body names its id as the request id', () => {
    expect(outboxEntrySchema.safeParse(entry).success).toBe(true);
  });

  it('refuses an entry whose body names another request id', () => {
    const body = { ...entry.body, requestId: '00000000-0000-4000-8000-0000000000a2' };
    expect(outboxEntrySchema.safeParse({ ...entry, body }).success).toBe(false);
  });

  it('answers a queued command with the same request id', () => {
    expect(queuedOutcomeSchema.parse({ status: 'queued', requestId: entry.id })).toEqual({
      status: 'queued',
      requestId: entry.id,
    });
  });
});
