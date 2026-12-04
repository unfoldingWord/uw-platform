import { raw } from 'hono/html';
import type { Principal } from '@uw/core/principal';
import type { Database } from '@uw/db/client';
import { Section } from '@uw/ui/components/section.tsx';
import { itemPlan } from '../../pages/plans.ts';
import { renderPage } from '../../pages/render-page.ts';
import { readPage } from '../../pages/store.ts';
import { pagePath } from './paths.ts';

export type ShownPlan = {
  readonly pageId: string;
  readonly title: string;
  readonly html: string;
};

type Reading = { readonly db: Database; readonly actor: Principal; readonly at: Date };

const focus = 'outline-offset-2 outline-accent-text focus-visible:outline-2';

export async function shownPlan(reading: Reading, itemId: string): Promise<ShownPlan | null> {
  const { db, actor, at } = reading;
  const plan = await itemPlan(db, actor, { itemId }, at);
  if (plan === null) return null;
  const page = await readPage(db, actor, plan.id, at);
  if (page === null) return null;
  const { html } = await renderPage(db, actor, page, at);
  return { pageId: page.id, title: page.title, html };
}

export function GatePlan(props: { readonly plan: ShownPlan }) {
  const { plan } = props;
  return (
    <Section
      title="The plan"
      sub={
        <a href={pagePath(plan.pageId)} class={`text-accent-text underline ${focus}`}>
          {plan.title}
        </a>
      }
    >
      <div data-page-body="">{raw(plan.html)}</div>
    </Section>
  );
}
