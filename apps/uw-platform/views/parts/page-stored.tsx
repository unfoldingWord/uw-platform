import type { Context } from 'hono';
import type { Child } from 'hono/jsx';
import { knowledgeFrontmatterSchema, type PageEntry } from '@uw/contracts';
import type { Principal } from '@uw/core/principal';
import type { Database, Executor } from '@uw/db/client';
import type { AppEnv } from '../../deps.ts';
import { commitOf } from '../../env.ts';
import type { Rendered } from '../../markdown/render.ts';
import { pagesInCategory } from '../../pages/categories.ts';
import { openComments } from '../../pages/comments.ts';
import { isFavourite } from '../../pages/favourites.ts';
import {
  policyReading,
  policyTargets,
  type PolicyReading,
  type PolicyTarget,
} from '../../pages/policy-reading.ts';
import { recordView } from '../../pages/recent.ts';
import { renderPage } from '../../pages/render-page.ts';
import { pendingReviewSets, type PendingReviewSet } from '../../pages/review-sets.ts';
import { pendingSuggestions, type PendingSuggestion } from '../../pages/suggestions.ts';
import type { PersonName } from '../../people/directory.ts';
import { withPanels } from './dashboard-panels.tsx';
import type { ScreenKernel } from './frame.tsx';
import { noComms, pageComms, type PageComms } from './page-comms.tsx';
import { categoryOf, type ShownPage } from './page-shown.ts';
import { typedParts } from './page-typed.tsx';
import { namesOf, shownIdentity } from './person-names.ts';
import { withViews } from './view-embed.tsx';

export type Stored = {
  readonly rendered: Rendered;
  readonly openComments: number;
  readonly favourite: boolean;
  readonly filed: readonly PageEntry[];
  readonly owner: PersonName | null;
  readonly typed: Child;
  readonly policy: PolicyReading | null;
  readonly suggestions: readonly PendingSuggestion[];
  readonly reviewSets: readonly PendingReviewSet[];
  readonly targets: readonly PolicyTarget[];
} & PageComms;

const nothingStored: Stored = {
  rendered: { html: '', headings: [] },
  openComments: 0,
  favourite: false,
  filed: [],
  owner: null,
  typed: null,
  policy: null,
  suggestions: [],
  reviewSets: [],
  targets: [],
  ...noComms,
};

async function ownerOf(db: Executor, page: ShownPage['page']): Promise<PersonName | null> {
  const filed = knowledgeFrontmatterSchema.safeParse(page.frontmatter);
  if (page.type !== 'knowledge' || !filed.success || filed.data.owner === null) return null;
  const names = await namesOf(db, [filed.data.owner]);
  const shown = shownIdentity(filed.data.owner, names, () => '');
  return shown.kind === 'person' ? shown.person : null;
}

async function policyExtras(
  db: Executor,
  reader: { readonly actor: Principal; readonly at: Date },
  shown: ShownPage,
): Promise<Pick<Stored, 'policy' | 'targets'>> {
  const policy = await policyReading(db, reader, shown.page);
  const copies = policy?.enforcement === 'template' && shown.canEdit;
  return { policy, targets: copies ? await policyTargets(db, reader) : [] };
}

async function renderedOf(
  c: Context<AppEnv>,
  db: Database,
  screen: ScreenKernel,
  page: ShownPage['page'],
): Promise<Rendered> {
  const drawn = await renderPage(db, screen.caller.actor, page, screen.at, commitOf(c.env));
  return withPanels(db, screen, page, await withViews(db, screen, drawn));
}

async function partsOf(
  c: Context<AppEnv>,
  db: Executor,
  screen: ScreenKernel,
  shown: ShownPage,
): Promise<PageComms & Pick<Stored, 'typed'>> {
  const [comms, typed] = await Promise.all([
    pageComms(c, db, screen, shown),
    typedParts(db, screen, shown.page),
  ]);
  return {
    ...comms,
    typed: (
      <>
        {typed}
        {comms.commsSections}
      </>
    ),
  };
}

export function filedOf(
  c: Context<AppEnv>,
  screen: ScreenKernel,
  page: ShownPage['page'],
): Promise<readonly PageEntry[]> {
  const database = c.get('database');
  const category = categoryOf(page);
  if (database === null || category === null) return Promise.resolve([]);
  return pagesInCategory(database.db, screen.caller.actor, category, screen.at).then(
    (found) => found ?? [],
  );
}

export async function storedExtras(
  c: Context<AppEnv>,
  screen: ScreenKernel,
  shown: ShownPage,
  filed: Promise<readonly PageEntry[]>,
): Promise<Stored> {
  const database = c.get('database');
  if (database === null) return nothingStored;
  const { db } = database;
  const { actor } = screen.caller;
  const { page } = shown;
  const [rendered, parts, comments, favourite, listed, owner, policy, suggestions, reviewSets] =
    await Promise.all([
      renderedOf(c, db, screen, page),
      partsOf(c, db, screen, shown),
      openComments(db, page.id),
      isFavourite(db, actor, page.id),
      filed,
      ownerOf(db, page),
      policyExtras(db, { actor, at: screen.at }, shown),
      pendingSuggestions(db, actor, page, screen.at),
      pendingReviewSets(db, actor, page, screen.at),
      recordView(db, actor, page.id, screen.at),
    ]);
  return {
    rendered,
    ...parts,
    openComments: comments,
    favourite,
    filed: listed,
    owner,
    ...policy,
    suggestions,
    reviewSets,
  };
}
