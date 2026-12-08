import type { Context } from 'hono';
import {
  knowledgeFrontmatterSchema,
  type JdCategory,
  type Page,
  type PageEntry,
  type PageType,
} from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { AppEnv } from '../../deps.ts';
import { versionsOf, type PageVersion } from '../../pages/history.ts';
import { backlinksOf } from '../../pages/links.ts';
import { listPages } from '../../pages/listing.ts';
import { readPage } from '../../pages/store.ts';
import { ancestorsAbove, type Ancestor } from '../../pages/tree.ts';
import { mainFragment, type ScreenKernel } from './frame.tsx';
import { moduleCodes, pageNames } from './names.ts';
import {
  agentQueuesPath,
  meetingsPath,
  pagePath,
  storiesPath,
  wikiPath,
  wikiPoliciesPath,
} from './paths.ts';
import { wikiBranch } from './wiki-tree.ts';

export const pageLink =
  'font-semibold text-accent-text underline outline-offset-2 outline-accent-text focus-visible:outline-2';

export const typeWords: Readonly<Record<PageType, string>> = {
  skill: 'Instructions page',
  persona: 'Agent page',
  learning: 'Learning',
  product: 'Product',
  system_goal: 'System goal',
  product_strategy: 'Product strategy',
  data_sources: 'Data sources',
  issue: 'Issue',
  platform: 'Platform page',
  decision: 'Decision',
  knowledge: 'Knowledge page',
  entry: 'Entry',
  profile: 'Profile',
  policy: 'Policy',
  portfolio: 'Portfolio',
  program: 'Program',
  project: 'Project',
  okr: 'OKR',
  charter: 'Charter',
  resource: 'Resource',
  measure: 'Measure',
  dashboard: 'Dashboard',
  impact_story: 'Impact story',
  evidence_ledger: 'Evidence ledger',
  meeting: 'Meeting',
  transcript: 'Transcript',
  intake: 'Intake item',
  plan: 'Plan',
};

const BACK = /^\/harnesses\/[0-9a-f-]{36}\/controls$/;
const FIXED_TYPES: ReadonlySet<string> = new Set(['issue', 'transcript']);

export function backOf(raw: string | undefined): string | null {
  return raw !== undefined && BACK.test(raw) ? raw : null;
}

export type ShownPage = {
  readonly page: Page;
  readonly versions: readonly PageVersion[];
  readonly canEdit: boolean;
  readonly ancestors: readonly Ancestor[];
  readonly children: readonly PageEntry[];
  readonly backlinks: readonly PageEntry[];
};

const CHILDREN_SHOWN = 200;

export async function shownPage(
  c: Context<AppEnv>,
  screen: ScreenKernel,
  pageId: string,
): Promise<ShownPage | null> {
  const database = c.get('database');
  if (database === null) return null;
  const { actor } = screen.caller;
  const under = { parent: pageId, limit: CHILDREN_SHOWN };
  const [page, versions, listed, backlinks, ancestors] = await Promise.all([
    readPage(database.db, actor, pageId, screen.at),
    versionsOf(database.db, pageId),
    listPages(database.db, actor, under, screen.at),
    backlinksOf(database.db, actor, pageId, screen.at),
    ancestorsAbove(database.db, actor, pageId, screen.at),
  ]);
  if (page === null) return null;
  const mayWrite = can(actor, 'write', { kind: 'area', area: page.jdArea }, screen.at);
  const canEdit = mayWrite && !FIXED_TYPES.has(page.type);
  return { page, versions, canEdit, ancestors, children: listed?.pages ?? [], backlinks };
}

function knowledgeCrumbs(shown: ShownPage) {
  const filed = knowledgeFrontmatterSchema.safeParse(shown.page.frontmatter);
  const category = filed.success
    ? [{ label: filed.data.jd_category, href: wikiPath(filed.data.jd_category) }]
    : [];
  const parents = shown.ancestors.map((parent) => ({
    label: parent.title,
    href: pagePath(parent.id),
  }));
  return [{ label: pageNames.wiki, href: wikiPath() }, ...category, ...parents];
}

const wikiCrumb = { label: pageNames.wiki, href: wikiPath() };

const wikiCrumbs: ReadonlyMap<string, readonly { label: string; href: string }[]> = new Map([
  ['policy', [wikiCrumb, { label: pageNames.wikiPolicies, href: wikiPoliciesPath() }]],
  ['charter', [wikiCrumb]],
  ['decision', [wikiCrumb]],
  ['learning', [wikiCrumb]],
  ['skill', [wikiCrumb]],
]);

type ModuleHome = { readonly label: string; readonly href: string; readonly code: string };

const meetingsHome: ModuleHome = {
  label: pageNames.meetings,
  href: meetingsPath(),
  code: moduleCodes.meetings,
};

const moduleHomes: ReadonlyMap<string, ModuleHome> = new Map([
  ['impact_story', { label: pageNames.stories, href: storiesPath(), code: moduleCodes.stories }],
  ['meeting', meetingsHome],
  ['transcript', meetingsHome],
  ['intake', meetingsHome],
]);

function leadOf(shown: ShownPage) {
  if (shown.page.type === 'knowledge') return knowledgeCrumbs(shown);
  const home = moduleHomes.get(shown.page.type);
  if (home !== undefined) return [{ label: home.label, href: home.href }];
  return (
    wikiCrumbs.get(shown.page.type) ?? [{ label: pageNames.agentQueues, href: agentQueuesPath() }]
  );
}

export function pageSpec(shown: ShownPage, last: string | null) {
  const { page } = shown;
  const wiki = page.type === 'knowledge' || wikiCrumbs.has(page.type);
  const home = moduleHomes.get(page.type);
  const lead = leadOf(shown);
  const here =
    last === null
      ? [{ label: page.title }]
      : [{ label: page.title, href: pagePath(page.id) }, { label: last }];
  return {
    title: page.title,
    current: wiki ? wikiPath() : (home?.href ?? pagePath(page.id)),
    code: wiki ? moduleCodes.pages : (home?.code ?? moduleCodes.agentQueues),
    crumbs: [...lead, ...here],
  };
}

export function markOf(page: Page): string {
  const filed = knowledgeFrontmatterSchema.safeParse(page.frontmatter);
  const jdId = page.type === 'knowledge' && filed.success ? filed.data.jd_id : null;
  return jdId ?? typeWords[page.type];
}

export function categoryOf(page: Page): JdCategory | null {
  const filed = knowledgeFrontmatterSchema.safeParse(page.frontmatter);
  return page.type === 'knowledge' && filed.success ? filed.data.jd_category : null;
}

export async function pageScreenSpec(
  c: Context<AppEnv>,
  screen: ScreenKernel,
  shown: ShownPage,
  last: string | null,
  pages?: readonly PageEntry[] | Promise<readonly PageEntry[]>,
) {
  const spec = pageSpec(shown, last);
  const database = c.get('database');
  const category = categoryOf(shown.page);
  if (category === null || database === null || mainFragment(c)) return spec;
  const { page, ancestors } = shown;
  const current = { id: page.id, title: page.title, topId: ancestors[0]?.id ?? page.id };
  const here = {
    category,
    current,
    ...(pages === undefined ? {} : { listing: Promise.resolve(pages) }),
  };
  const branch = await wikiBranch(database.db, screen.caller.actor, screen.at, here);
  return { ...spec, current: pagePath(shown.page.id), branch };
}
