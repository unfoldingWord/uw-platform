import { eq } from 'drizzle-orm';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import type { Database } from '@uw/db/client';
import { pages } from '@uw/db/schema';
import { seedPage } from '@uw/db/test-seed';
import { person } from '../testing/commands.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { screenProblems } from '../testing/screen-checks.ts';
import { getHtml, postForm } from '../testing/views.ts';

const ORIGIN = { origin: 'http://localhost' };
const PATH = '/wiki/policies/new';
const AREA = '00-09';
const PROGRAM = '00000000-0000-4000-8000-000000004b01';
const OTHER_PROGRAM = '00000000-0000-4000-8000-000000004b02';
const ORG_DEFAULT = '00000000-0000-4000-8000-000000004b11';
const ORG_REQUIRED = '00000000-0000-4000-8000-000000004b12';
const SIBLING_DEFAULT = '00000000-0000-4000-8000-000000004b13';
const DRAFT_DEFAULT = '00000000-0000-4000-8000-000000004b14';

type World = { readonly db: Database; readonly editor: string };

function documentOf(text: string): Document {
  return new JSDOM(text).window.document;
}

function noteOf(text: string): string {
  return documentOf(text).querySelector('main [role="note"]')?.textContent ?? '';
}

function optionValues(document: Document, name: string): readonly string[] {
  return [...document.querySelectorAll(`select[name="${name}"] option`)].map(
    (option) => option.getAttribute('value') ?? '',
  );
}

async function seedProgram(db: Database, id: string, title: string): Promise<void> {
  const slug = title.toLowerCase().replaceAll(' ', '-');
  await seedPage(db, {
    id,
    type: 'program',
    status: 'active',
    jdArea: AREA,
    slug,
    title,
    bodyMd: '',
  });
}

type Seeded = {
  readonly id: string;
  readonly title: string;
  readonly enforcement: string;
  readonly appliesTo: string | null;
  readonly status: 'active' | 'draft';
};

async function seedPolicy(db: Database, policy: Seeded): Promise<void> {
  await seedPage(db, {
    id: policy.id,
    type: 'policy',
    status: policy.status,
    jdArea: AREA,
    slug: `policy-${policy.id.slice(-4)}`,
    title: policy.title,
    bodyMd: `${policy.title}.`,
    frontmatter: {
      enforcement: policy.enforcement,
      applies_to: policy.appliesTo,
      effective_from: '2026-01-01',
    },
  });
}

async function inWorld(work: (world: World) => Promise<void>): Promise<void> {
  await withAppDatabase(async (db) => {
    const editor = await person(db, 'policy-writer', 'editor', AREA);
    await seedProgram(db, PROGRAM, 'Gateway languages');
    await seedProgram(db, OTHER_PROGRAM, 'Open bible stories');
    const seeds: readonly Seeded[] = [
      {
        id: ORG_DEFAULT,
        title: 'Org default',
        enforcement: 'default',
        appliesTo: null,
        status: 'active',
      },
      {
        id: ORG_REQUIRED,
        title: 'Org required',
        enforcement: 'required',
        appliesTo: null,
        status: 'active',
      },
      {
        id: SIBLING_DEFAULT,
        title: 'Sibling default',
        enforcement: 'default',
        appliesTo: OTHER_PROGRAM,
        status: 'active',
      },
      {
        id: DRAFT_DEFAULT,
        title: 'Draft default',
        enforcement: 'default',
        appliesTo: null,
        status: 'draft',
      },
    ];
    for (const seed of seeds) await seedPolicy(db, seed);
    await work({ db, editor: editor.email });
  });
}

function filled(fields: Readonly<Record<string, string>> = {}): URLSearchParams {
  return new URLSearchParams({
    requestId: crypto.randomUUID(),
    title: 'Review sign-off',
    jdArea: AREA,
    appliesTo: PROGRAM,
    enforcement: 'default',
    from: '2027-01-01',
    until: '',
    supersedes: '',
    bodyMd: '## Purpose\n\nTwo people sign off.',
    ...fields,
  });
}

const send = (world: World, body: URLSearchParams, email = world.editor) =>
  postForm(world.db, email, PATH, body, ORIGIN);

async function titled(world: World, title: string) {
  return world.db.select().from(pages).where(eq(pages.title, title));
}

async function savesADraftThatSupersedesAnOrganizationDefault(world: World): Promise<void> {
  const listed = documentOf((await getHtml(world.db, world.editor, '/wiki/policies')).text);
  expect(listed.querySelector(`main a[href="${PATH}"]`)).not.toBeNull();
  const shown = await getHtml(world.db, world.editor, PATH);
  expect(shown.status).toBe(200);
  expect(await screenProblems(shown.text)).toEqual([]);
  const document = documentOf(shown.text);
  expect(optionValues(document, 'jdArea')).toEqual([AREA]);
  expect(optionValues(document, 'appliesTo')).toEqual(['', PROGRAM, OTHER_PROGRAM]);
  expect(optionValues(document, 'supersedes')).toEqual(['', ORG_DEFAULT, SIBLING_DEFAULT]);
  const sent = await send(world, filled({ enforcement: 'required', supersedes: ORG_DEFAULT }));
  expect(sent.status).toBe(303);
  const [made] = await titled(world, 'Review sign-off');
  expect(made?.type).toBe('policy');
  expect(made?.status).toBe('draft');
  expect(made?.frontmatter).toMatchObject({
    enforcement: 'required',
    applies_to: PROGRAM,
    supersedes: [ORG_DEFAULT],
    effective_from: '2027-01-01',
    effective_until: null,
  });
  expect(sent.headers.get('location')).toBe(`/pages/${made?.id}?saved=1`);
  const page = documentOf((await getHtml(world.db, world.editor, `/pages/${made?.id}`)).text);
  expect(page.querySelector('[data-page-facts]')?.textContent).toContain('Program');
}

async function refusesWhatItCannotSupersede(world: World): Promise<void> {
  const cases: readonly (readonly [string, Readonly<Record<string, string>>])[] = [
    ['forged', { supersedes: crypto.randomUUID() }],
    ['required', { supersedes: ORG_REQUIRED }],
    ['draft', { supersedes: DRAFT_DEFAULT }],
    ['sibling', { supersedes: SIBLING_DEFAULT }],
    ['same level', { appliesTo: '', supersedes: ORG_DEFAULT }],
    ['template', { enforcement: 'template', supersedes: ORG_DEFAULT }],
  ];
  for (const [label, fields] of cases) {
    const sent = await send(world, filled({ ...fields, title: `Supersedes ${label}` }));
    expect(sent.status, label).toBe(200);
    expect(noteOf(sent.text), label).toContain('can supersede only an active default policy');
    expect(await titled(world, `Supersedes ${label}`), label).toHaveLength(0);
  }
}

async function refusesMalformedValuesRatherThanWidening(world: World): Promise<void> {
  const cases: readonly (readonly [string, URLSearchParams, string])[] = [
    [
      'bad target',
      filled({ title: 'Bad target', appliesTo: 'not-a-page' }),
      'Pick what the policy applies to',
    ],
    [
      'unknown target',
      filled({ title: 'Unknown target', appliesTo: crypto.randomUUID() }),
      'Pick what the policy applies to',
    ],
    [
      'bad enforcement',
      filled({ title: 'Bad enforcement', enforcement: 'strict' }),
      'Pick required, default or template',
    ],
    [
      'trailing date',
      filled({ title: 'Trailing date', from: '2027-01-01garbage' }),
      'sent twice or is too long',
    ],
    [
      'backwards',
      filled({ title: 'Backwards', from: '2027-02-01', until: '2027-01-01' }),
      'end after the start',
    ],
    [
      'long body',
      filled({ title: 'Long body', bodyMd: 'x'.repeat(20001) }),
      'longer than 20000 characters',
    ],
    [
      'other area',
      filled({ title: 'Other area', jdArea: '20-29' }),
      'Pick an area you can write in',
    ],
  ];
  for (const [label, body, words] of cases) {
    const sent = await send(world, body);
    expect(sent.status, label).toBe(200);
    expect(noteOf(sent.text), label).toContain(words);
    expect(await titled(world, body.get('title') ?? ''), label).toHaveLength(0);
  }
}

async function refusesARepeatedField(world: World): Promise<void> {
  const twice = filled({ title: 'Twice' });
  twice.append('appliesTo', OTHER_PROGRAM);
  expect(noteOf((await send(world, twice)).text)).toContain('sent twice or is too long');
  expect(await titled(world, 'Twice')).toHaveLength(0);
}

async function aReplayedRequestIdCannotNameAnotherPage(world: World): Promise<void> {
  const requestId = crypto.randomUUID();
  const first = await send(world, filled({ requestId, title: 'First of two' }));
  expect(first.status).toBe(303);
  const again = await send(world, filled({ requestId, title: 'Second of two' }));
  expect(again.status).toBe(200);
  expect(noteOf(again.text)).toContain('already used to save a different page');
  expect(await titled(world, 'Second of two')).toHaveLength(0);
}

async function aViewerCannotWriteAPolicy(world: World): Promise<void> {
  const viewer = await person(world.db, 'policy-reader', 'viewer', AREA);
  const shown = await getHtml(world.db, viewer.email, PATH);
  expect(shown.status).toBe(200);
  const main = documentOf(shown.text).querySelector('main');
  expect(main?.querySelector('form')).toBeNull();
  expect(main?.querySelector('[role="note"]')?.textContent).toContain('Only an editor');
  await send(world, filled({ title: 'Sneaky' }), viewer.email);
  expect(await titled(world, 'Sneaky')).toHaveLength(0);
}

describe.skipIf(!testServer)('New Policy: a person writes a draft policy', () => {
  it('saves a draft at its target’s level that supersedes a default above it', () =>
    inWorld(savesADraftThatSupersedesAnOrganizationDefault));
  it('refuses forged, required, draft, sibling, same-level and template supersedes', () =>
    inWorld(refusesWhatItCannotSupersede));
  it('refuses malformed, repeated and over-long values instead of widening them', () =>
    inWorld(refusesMalformedValuesRatherThanWidening));
  it('refuses a field sent twice', () => inWorld(refusesARepeatedField));
  it('refuses a request id replayed for a different policy', () =>
    inWorld(aReplayedRequestIdCannotNameAnotherPage));
  it('shows a viewer why there is no form and saves nothing they post', () =>
    inWorld(aViewerCannotWriteAPolicy));
});
