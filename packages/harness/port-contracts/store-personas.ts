import { describe, expect, it } from 'vitest';
import type { Identity } from '@uw/contracts';
import type { Store } from '../ports.ts';
import type { SeededPage } from './store-gateways.ts';
import { describeStoreLedgers } from './store-ledgers.ts';
import { seedHarness, uid } from './store-gateway-fixtures.ts';

export type PageVersionRow = {
  readonly version: number;
  readonly status: string;
  readonly editSource: string;
  readonly traceId: string | null;
  readonly frontmatterStatus: unknown;
};

export type PageRewrite = {
  readonly bodyMd?: string;
  readonly frontmatter?: Readonly<Record<string, unknown>>;
  readonly status?: 'draft' | 'suggested' | 'active' | 'retired';
};

type PersonasSubject = () => {
  readonly store: Store;
  seedPage(page: SeededPage): Promise<void>;
  pageVersions(pageId: string): Promise<readonly PageVersionRow[]>;
  snapshotPage(pageId: string): Promise<void>;
  rewritePage(pageId: string, change: PageRewrite): Promise<void>;
};

const admin = 'human:00000000-0000-4000-8000-000000000001' as Identity;
const traceId = uid(0x60ff);

function personaFrontmatter(harnessBase: number, identity: string) {
  return {
    identity,
    owner: admin,
    harness: uid(harnessBase),
    toolset: ['read_page'],
    run_shape: 'workflow-run',
    engine: 'openrouter-messages',
    model: 'z-ai/glm-5.3',
    provider: 'z-ai',
    budget: { monthly_minor: 5000, currency: 'USD' },
    capability: 'build',
    requires_tools: ['read_page'],
    status: 'suggested',
  };
}

function pageOf(
  base: number,
  n: number,
  page: Partial<SeededPage>,
  frontmatter: Readonly<Record<string, unknown>> = {},
): SeededPage {
  return {
    id: uid(base + 0x20 + n),
    type: 'persona',
    status: 'suggested',
    jdArea: '80-89',
    title: `Persona ${n}`,
    bodyMd: 'body',
    slug: `gateway-personas-${base.toString(16)}-${n}`,
    ...page,
    frontmatter: { ...personaFrontmatter(base, `agent:p${n}`), ...frontmatter },
  };
}

function describeFlip(subject: PersonasSubject): void {
  it('activatePersona flips a suggested persona at the expected version and snapshots it', async () => {
    await subject().store.transaction((tx) => seedHarness(tx, 0x6000, 'gateway-personas-flip'));
    const page = pageOf(0x6000, 1, {});
    await subject().seedPage(page);
    const flipped = await subject().store.transaction((tx) =>
      tx.pages.write.activatePersona({
        pageId: page.id,
        expectedVersion: 1,
        editSource: admin,
        traceId,
      }),
    );
    expect(flipped).toMatchObject({ id: page.id, status: 'active', version: 2 });
    expect(flipped?.frontmatter['status']).toBe('active');
    expect(flipped?.frontmatter['identity']).toBe('agent:p1');
    expect(await subject().pageVersions(page.id)).toEqual([
      { version: 2, status: 'active', editSource: admin, traceId, frontmatterStatus: 'active' },
    ]);
  });

  it('activatePersona answers null for a stale version, an active page or another type, and changes nothing', async () => {
    await subject().store.transaction((tx) => seedHarness(tx, 0x6080, 'gateway-personas-stale'));
    const suggested = pageOf(0x6080, 1, {});
    const active = pageOf(0x6080, 2, { status: 'active' }, { status: 'active' });
    const learning = pageOf(0x6080, 3, { type: 'learning' }, {});
    for (const page of [suggested, active, learning]) await subject().seedPage(page);
    const flip = (pageId: string, expectedVersion: number) =>
      subject().store.transaction((tx) =>
        tx.pages.write.activatePersona({ pageId, expectedVersion, editSource: admin, traceId }),
      );
    expect(await flip(suggested.id, 2)).toBeNull();
    expect(await flip(active.id, 1)).toBeNull();
    expect(await flip(learning.id, 1)).toBeNull();
    expect(await flip(uid(0x60fe), 1)).toBeNull();
    const after = await subject().store.transaction((tx) =>
      tx.pages.read.facts([suggested.id, active.id, learning.id]),
    );
    expect(after.map((page) => [page.status, page.version])).toEqual([
      ['suggested', 1],
      ['active', 1],
      ['suggested', 1],
    ]);
    for (const page of [suggested, active, learning]) {
      expect(await subject().pageVersions(page.id)).toEqual([]);
    }
  });
}

async function projectionPages(
  subject: PersonasSubject,
): Promise<readonly [SeededPage, SeededPage]> {
  await subject().store.transaction((tx) => seedHarness(tx, 0x6100, 'gateway-personas-proj'));
  const active = { status: 'active' } as const;
  const one = pageOf(0x6100, 1, active, { identity: 'agent:proj', status: 'active' });
  const two = pageOf(0x6100, 2, active, { identity: 'agent:proj', status: 'active' });
  for (const page of [one, two]) {
    await subject().seedPage(page);
    await subject().snapshotPage(page.id);
  }
  return [one, two];
}

function describeProjectionUpsert(subject: PersonasSubject): void {
  it('the projection upserts on identity, moves a page to a new identity, and answers the active page', async () => {
    const [one, two] = await projectionPages(subject);
    const identity = 'agent:proj' as Identity;
    const renamed = 'agent:proj-renamed' as Identity;
    const harnessId = uid(0x6100);
    const read = await subject().store.transaction(async (tx) => {
      await tx.personas.write.upsert({ identity, harnessId, pageId: one.id, activatedVersion: 1 });
      const first = await tx.personas.read.active(identity, harnessId);
      await tx.personas.write.upsert({ identity, harnessId, pageId: two.id, activatedVersion: 1 });
      const second = await tx.personas.read.byIdentity(identity);
      const active = await tx.personas.read.active(identity, harnessId);
      await tx.personas.write.upsert({
        identity: renamed,
        harnessId,
        pageId: two.id,
        activatedVersion: 1,
      });
      return {
        first: first?.id,
        second,
        active: active?.id,
        old: await tx.personas.read.byIdentity(identity),
        moved: await tx.personas.read.byIdentity(renamed),
        missing: await tx.personas.read.byIdentity('agent:nobody' as Identity),
      };
    });
    expect(read).toEqual({
      first: one.id,
      second: { identity, harnessId, pageId: two.id, activatedVersion: 1 },
      active: two.id,
      old: null,
      moved: { identity: renamed, harnessId, pageId: two.id, activatedVersion: 1 },
      missing: null,
    });
  });
}

function droppedRows(): readonly (readonly [Identity, SeededPage])[] {
  const active = { status: 'active' } as const;
  const named: readonly [string, Partial<SeededPage>, Readonly<Record<string, unknown>>][] = [
    ['agent:retired', { status: 'retired' }, { identity: 'agent:retired' }],
    ['agent:renamed', active, { identity: 'agent:elsewhere' }],
    ['agent:moved', active, { identity: 'agent:moved', harness: uid(0x6200) }],
    ['agent:broken', active, { identity: 'agent:broken', toolset: 'all' }],
    ['agent:held', active, { identity: 'agent:held', status: 'active' }],
  ];
  return named.map(([identity, page, frontmatter], index) => [
    identity as Identity,
    pageOf(0x6180, index + 1, page, frontmatter),
  ]);
}

function describeProjectionDrops(subject: PersonasSubject): void {
  it('the projection answers nothing for a retired page or one whose frontmatter names another identity or harness', async () => {
    await subject().store.transaction(async (tx) => {
      await seedHarness(tx, 0x6180, 'gateway-personas-drop');
      await seedHarness(tx, 0x6200, 'gateway-personas-other');
    });
    const harnessId = uid(0x6180);
    const rows = droppedRows();
    for (const [, page] of rows) {
      await subject().seedPage(page);
      await subject().snapshotPage(page.id);
    }
    const read = await subject().store.transaction(async (tx) => {
      for (const [identity, page] of rows) {
        await tx.personas.write.upsert({
          identity,
          harnessId,
          pageId: page.id,
          activatedVersion: 1,
        });
      }
      const active = (identity: string, harness = harnessId) =>
        tx.personas.read.active(identity as Identity, harness).then((page) => page?.id ?? null);
      return [
        await active('agent:retired'),
        await active('agent:renamed'),
        await active('agent:moved'),
        await active('agent:broken'),
        await active('agent:held', uid(0x6200)),
        await active('agent:held'),
      ];
    });
    expect(read).toEqual([null, null, null, null, null, rows[4]?.[1].id]);
  });
}

function describePersonasOf(subject: PersonasSubject): void {
  it('personasOf lists every persona page of one workflow by title, whatever its status', async () => {
    await subject().store.transaction(async (tx) => {
      await seedHarness(tx, 0xa300, 'gateway-personas-list');
      await seedHarness(tx, 0xa400, 'gateway-personas-list-other');
    });
    const reviewer = pageOf(0xa300, 1, { title: 'Reviewer' });
    const builder = pageOf(0xa300, 2, { title: 'Builder', status: 'active' }, { status: 'active' });
    const retired = pageOf(0xa300, 3, { title: 'Old', status: 'retired' }, { status: 'retired' });
    const elsewhere = pageOf(0xa300, 4, { title: 'Elsewhere' }, { harness: uid(0xa400) });
    const learning = pageOf(0xa300, 5, { title: 'Learning', type: 'learning' });
    for (const page of [reviewer, builder, retired, elsewhere, learning]) {
      await subject().seedPage(page);
    }
    const listed = await subject().store.transaction((tx) => tx.pages.read.personasOf(uid(0xa300)));
    expect(listed.map((page) => page.id)).toEqual([builder.id, retired.id, reviewer.id]);
    expect(listed[0]).toMatchObject({ status: 'active', type: 'persona', title: 'Builder' });
  });
}

const pinned = 'agent:pinned' as Identity;

async function activatedPage(
  subject: PersonasSubject,
  base: number,
  page: Partial<SeededPage>,
): Promise<SeededPage> {
  await subject().store.transaction((tx) =>
    seedHarness(tx, base, `gateway-personas-${base.toString(16)}`),
  );
  const seeded = pageOf(base, 1, page, { identity: pinned });
  await subject().seedPage(seeded);
  await subject().store.transaction(async (tx) => {
    await tx.pages.write.activatePersona({
      pageId: seeded.id,
      expectedVersion: 1,
      editSource: admin,
      traceId,
    });
    await tx.personas.write.upsert({
      identity: pinned,
      harnessId: uid(base),
      pageId: seeded.id,
      activatedVersion: 2,
    });
  });
  return seeded;
}

function pinnedOn(subject: PersonasSubject, base: number) {
  return subject().store.transaction((tx) => tx.personas.read.active(pinned, uid(base)));
}

function describeActivatedVersion(subject: PersonasSubject): void {
  it('a run reads the activated version, not text written to the page directly afterwards', async () => {
    const page = await activatedPage(subject, 0x6280, { bodyMd: 'the activated text' });
    const frontmatter = {
      ...personaFrontmatter(0x6280, pinned),
      status: 'active',
      toolset: ['read_page', 'write_page'],
    };
    await subject().rewritePage(page.id, { bodyMd: 'text nobody activated', frontmatter });
    const facts = await pinnedOn(subject, 0x6280);
    expect(facts).toMatchObject({ id: page.id, version: 2, bodyMd: 'the activated text' });
    expect(facts?.frontmatter['toolset']).toEqual(['read_page']);
    const live = await subject().store.transaction((tx) => tx.pages.read.facts([page.id]));
    expect(live[0]).toMatchObject({ version: 3, bodyMd: 'text nobody activated' });
    expect(
      await subject().store.transaction((tx) => tx.personas.read.activatedVersion(page.id)),
    ).toBe(2);
  });

  it('an edited persona waiting for activation keeps its activated version, and a retired one stops', async () => {
    const page = await activatedPage(subject, 0x6800, { bodyMd: 'the activated text' });
    await subject().rewritePage(page.id, { bodyMd: 'an edit', status: 'suggested' });
    expect((await pinnedOn(subject, 0x6800))?.bodyMd).toBe('the activated text');
    await subject().rewritePage(page.id, { status: 'retired' });
    expect(await pinnedOn(subject, 0x6800)).toBeNull();
  });
}

function describeReactivation(subject: PersonasSubject): void {
  it('activatePersona flips an active page newer than its activated version, and only at the expected version', async () => {
    const page = await activatedPage(subject, 0x6380, {});
    const flip = (expectedVersion: number) =>
      subject().store.transaction((tx) =>
        tx.pages.write.activatePersona({
          pageId: page.id,
          expectedVersion,
          editSource: admin,
          traceId,
        }),
      );
    expect(await flip(2)).toBeNull();
    await subject().rewritePage(page.id, { bodyMd: 'a correction' });
    expect(await flip(2)).toBeNull();
    expect(await flip(3)).toMatchObject({ status: 'active', version: 4, bodyMd: 'a correction' });
  });
}

export function describeStorePersonas(adapter: string, subject: PersonasSubject): void {
  describe(`DX-3 store pages and personas gateways on ${adapter}`, () => {
    describeFlip(subject);
    describeActivatedVersion(subject);
    describeReactivation(subject);
    describeProjectionUpsert(subject);
    describeProjectionDrops(subject);
    describePersonasOf(subject);
  });
  describeStoreLedgers(adapter, subject);
}
