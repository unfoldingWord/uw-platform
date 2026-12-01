import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Database } from '@uw/db/client';
import { agentOf } from '../testing/kernel.ts';
import { collectionsAt, personWith } from '../testing/collections.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { confirmPage } from './confirm.ts';
import { fileIntake, type IntakeFiling } from './intake-pages.ts';

const AREA = '80-89';
const at = collectionsAt;
const write = () => ({ traceId: randomUUID(), at });

function filing(change: Partial<IntakeFiling> = {}): IntakeFiling {
  return {
    pageId: randomUUID(),
    requestId: randomUUID(),
    jdArea: AREA,
    title: 'Translate the onboarding guide',
    bodyMd: 'Asked for in chat.',
    parentId: null,
    kind: 'request',
    filedVia: 'chat',
    entity: null,
    topic: 'onboarding',
    ...change,
  };
}

async function provesSuggestedThenConfirmed(db: Database) {
  const ed = await personWith(db, 'ed', [{ role: 'editor', area: AREA }]);
  const filed = await fileIntake(db, agentOf(ed, 'laptop'), filing({ kind: 'idea' }), write());
  if (!filed.ok) throw new Error(`refused: ${filed.reason}`);
  expect(filed.page).toMatchObject({
    type: 'intake',
    status: 'suggested',
    frontmatter: { kind: 'idea', filedVia: 'chat', entity: null, topic: 'onboarding' },
  });
  const confirm = {
    command: 'confirm_page',
    requestId: randomUUID(),
    pageId: filed.page.id,
    expectedVersion: filed.page.version,
  } as const;
  expect(await confirmPage(db, ed, confirm, randomUUID(), at)).toMatchObject({
    ok: true,
    page: { status: 'active' },
  });
}

async function provesReaderAndUnseenEntityRefused(db: Database) {
  const reader = await personWith(db, 're', [{ role: 'viewer', area: AREA }]);
  expect(await fileIntake(db, reader, filing(), write())).toMatchObject({
    ok: false,
    reason: 'not_permitted',
  });
  const ed = await personWith(db, 'ed', [{ role: 'editor', area: AREA }]);
  expect(await fileIntake(db, ed, filing({ entity: randomUUID() }), write())).toMatchObject({
    ok: false,
    reason: 'page_not_found',
  });
}

describe.skipIf(!testServer)('D9 intake is filed suggested and confirmed by a person', () => {
  it('CM-23 fileIntake creates a suggested intake page and confirm_page moves it on', () =>
    withAppDatabase(provesSuggestedThenConfirmed));
  it('refuses a reader and an entity out of reach', () =>
    withAppDatabase(provesReaderAndUnseenEntityRefused));
});
