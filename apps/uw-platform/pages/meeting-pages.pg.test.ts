import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Database } from '@uw/db/client';
import { collectionsAt, personWith } from '../testing/collections.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { ensureMeetingPage, type MeetingPageInput } from './meeting-pages.ts';
import { readPage } from './store.ts';

const AREA = '80-89';
const at = collectionsAt;
const write = () => ({ traceId: randomUUID(), at });

function meeting(change: Partial<MeetingPageInput> = {}): MeetingPageInput {
  return {
    pageId: randomUUID(),
    requestId: randomUUID(),
    jdArea: AREA,
    title: 'Weekly Sync: Bible Translation',
    startsAt: new Date('2026-11-20T10:00:00.000Z'),
    timeZone: 'Africa/Nairobi',
    parentId: null,
    bodyMd: '',
    ...change,
  };
}

async function provesIdempotent(db: Database) {
  const ed = await personWith(db, 'ed', [{ role: 'editor', area: AREA }]);
  const input = meeting();
  expect(await ensureMeetingPage(db, ed, input, write())).toEqual({
    ok: true,
    pageId: input.pageId,
    created: true,
  });
  expect(await ensureMeetingPage(db, ed, { ...input, requestId: randomUUID() }, write())).toEqual({
    ok: true,
    pageId: input.pageId,
    created: false,
  });
  const page = await readPage(db, ed, input.pageId, at);
  expect(page).toMatchObject({
    type: 'meeting',
    status: 'active',
    slug: 'meeting-2026-11-20-weekly-sync-bible-translation',
    frontmatter: { timeZone: 'Africa/Nairobi' },
  });
}

async function provesSlugTakenFallsBack(db: Database) {
  const ed = await personWith(db, 'ed', [{ role: 'editor', area: AREA }]);
  await ensureMeetingPage(db, ed, meeting(), write());
  const second = meeting();
  expect(await ensureMeetingPage(db, ed, second, write())).toMatchObject({ created: true });
  expect((await readPage(db, ed, second.pageId, at))?.slug).toBe(
    `meeting-2026-11-20-weekly-sync-bible-translation-${second.pageId.slice(0, 8)}`,
  );
}

async function provesReaderRefused(db: Database) {
  const reader = await personWith(db, 're', [{ role: 'viewer', area: AREA }]);
  expect(await ensureMeetingPage(db, reader, meeting(), write())).toEqual({
    ok: false,
    reason: 'not_permitted',
  });
}

describe.skipIf(!testServer)('D6 ensureMeetingPage writes a meeting page once', () => {
  it('creates the page on first call and returns it after', () =>
    withAppDatabase(provesIdempotent));
  it('adds the id to a taken slug', () => withAppDatabase(provesSlugTakenFallsBack));
  it('refuses a reader of the area', () => withAppDatabase(provesReaderRefused));
});
