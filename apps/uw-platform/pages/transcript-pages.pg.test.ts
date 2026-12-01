import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Principal } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { pages } from '@uw/db/schema';
import { seedPage } from '@uw/db/test-seed';
import { agentOf } from '../testing/kernel.ts';
import { collectionsAt, personWith } from '../testing/collections.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { createPage, readPage, updatePage } from './store.ts';
import { createTranscriptPage, setTranscriptSpeakers } from './transcript-pages.ts';

const AREA = '80-89';
const at = collectionsAt;
const BODY = '**Ana** [00:00:05] We start with the budget.\n**Ben** [00:00:09] Agreed.';
const write = () => ({ traceId: randomUUID(), at });

async function meetingPage(db: Database): Promise<string> {
  const id = randomUUID();
  await seedPage(db, {
    id,
    type: 'meeting',
    jdArea: AREA,
    slug: `meeting-2026-11-20-weekly-${id.slice(0, 8)}`,
    title: 'Weekly',
    bodyMd: '',
    status: 'active',
    frontmatter: { timeZone: null },
  });
  return id;
}

function transcriptOf(meeting: string, pageId: string = randomUUID()) {
  return {
    pageId,
    title: 'Weekly transcript',
    bodyMd: BODY,
    frontmatter: {
      meeting,
      source: 'zoom',
      sourceId: 'abc==',
      recordedAt: '2026-11-20T10:00:00.000Z',
      durationSeconds: 1800,
    },
  } as const;
}

async function editor(db: Database): Promise<Principal> {
  return personWith(db, 'ed', [{ role: 'editor', area: AREA }]);
}

async function provesWritesOnce(db: Database) {
  const ed = await editor(db);
  const meeting = await meetingPage(db);
  const first = await createTranscriptPage(db, ed, transcriptOf(meeting), write());
  expect(first).toMatchObject({ ok: true, created: true });
  const again = await createTranscriptPage(db, ed, transcriptOf(meeting), write());
  expect(again).toEqual({ ...first, created: false });
  const rows = await db
    .select()
    .from(pages)
    .where(and(eq(pages.type, 'transcript'), eq(pages.jdArea, AREA)));
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ bodyMd: BODY, status: 'active', version: 1 });
  expect(rows[0]?.frontmatter).toMatchObject({ speakers: [], language: null });
}

async function provesRefusals(db: Database) {
  const ed = await editor(db);
  const reader = await personWith(db, 're', [{ role: 'viewer', area: AREA }]);
  const meeting = await meetingPage(db);
  expect(await createTranscriptPage(db, reader, transcriptOf(meeting), write())).toEqual({
    ok: false,
    reason: 'not_permitted',
  });
  expect(await createTranscriptPage(db, ed, transcriptOf(randomUUID()), write())).toEqual({
    ok: false,
    reason: 'meeting_not_found',
  });
}

async function provesOrdinaryPathsRefuse(db: Database) {
  const ed = await editor(db);
  const meeting = await meetingPage(db);
  const input = transcriptOf(meeting);
  const ordinary = {
    command: 'create_page',
    requestId: randomUUID(),
    pageId: randomUUID(),
    type: 'transcript',
    jdArea: AREA,
    slug: 'a-transcript',
    title: input.title,
    parentId: null,
    frontmatter: input.frontmatter,
    bodyMd: BODY,
    status: 'active',
  } as const;
  expect(await createPage(db, ed, ordinary, randomUUID(), at)).toMatchObject({
    reason: 'transcript_fixed',
  });
  await createTranscriptPage(db, ed, input, write());
  const stored = await readPage(db, ed, input.pageId, at);
  if (stored === null) throw new Error('the transcript is readable');
  const edit = {
    ...stored,
    command: 'update_page',
    requestId: randomUUID(),
    pageId: stored.id,
    expectedVersion: stored.version,
    bodyMd: 'rewritten',
  } as const;
  expect(await updatePage(db, ed, edit, randomUUID(), at)).toMatchObject({
    reason: 'transcript_fixed',
  });
}

async function provesSpeakersOnly(db: Database) {
  const ed = await editor(db);
  const meeting = await meetingPage(db);
  const input = transcriptOf(meeting);
  await createTranscriptPage(db, ed, input, write());
  const speakers = [{ label: 'Ana', personId: ed.personId }];
  const command = { pageId: input.pageId, requestId: randomUUID(), speakers };
  const mapped = await setTranscriptSpeakers(db, ed, command, write());
  expect(mapped).toMatchObject({ ok: true, page: { version: 2, bodyMd: BODY } });
  expect((await readPage(db, ed, input.pageId, at))?.frontmatter).toMatchObject({ speakers });
  const agent = agentOf(ed, 'laptop');
  const byAgent = { ...command, requestId: randomUUID() };
  expect(await setTranscriptSpeakers(db, agent, byAgent, write())).toEqual({
    ok: false,
    reason: 'not_permitted',
  });
}

describe.skipIf(!testServer)('D5 a transcript is written once and never edited', () => {
  it('createTranscriptPage writes once', () => withAppDatabase(provesWritesOnce));
  it('refuses a reader and a meeting that does not exist', () => withAppDatabase(provesRefusals));
  it('CM-10 ordinary create and edit refuse a transcript', () =>
    withAppDatabase(provesOrdinaryPathsRefuse));
  it('maps speakers in frontmatter and leaves the body alone', () =>
    withAppDatabase(provesSpeakersOnly));
});
