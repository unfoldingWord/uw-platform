import { randomUUID } from 'node:crypto';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import type { Database } from '@uw/db/client';
import { seedPage } from '@uw/db/test-seed';
import { softwareHarness } from '../testing/commands.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { getHtml } from '../testing/views.ts';

const ROWAN = 'rowan.test@unfoldingword.org';

async function personaWith(db: Database, harnessId: string, monthlyMinor: number) {
  const pageId = randomUUID();
  await seedPage(db, {
    id: pageId,
    type: 'persona',
    status: 'suggested',
    jdArea: '80-89',
    slug: `persona-builder-${String(monthlyMinor)}`,
    title: 'Builder',
    bodyMd: '---\nname: builder\ndescription: Builder builds.\n---\nBuild it.',
    frontmatter: {
      identity: 'agent:builder',
      owner: 'human:00000000-0000-4000-8000-000000000001',
      harness: harnessId,
      toolset: ['read_page'],
      run_shape: 'workflow-run',
      engine: 'claude-messages',
      model: 'claude-sonnet-5',
      provider: 'anthropic',
      budget: { monthly_minor: monthlyMinor, currency: 'USD' },
      capability: 'build',
      requires_tools: ['read_page'],
      status: 'suggested',
    },
  });
  return pageId;
}

async function budgetShown(db: Database, monthlyMinor: number) {
  const { harnessId } = await softwareHarness(db);
  const pageId = await personaWith(db, harnessId, monthlyMinor);
  const page = await getHtml(db, ROWAN, `/personas/${pageId}`);
  const document = new JSDOM(page.text).window.document;
  return document.querySelector('main [data-persona-budget]');
}

async function underBudget(db: Database): Promise<void> {
  const shown = await budgetShown(db, 20_000);
  expect(shown?.textContent).toContain('$200.00');
  expect(shown?.textContent).toContain('$0.00 spent this month');
  expect(shown?.querySelector('[data-budget-spent]')).toBeNull();
}

async function noBudget(db: Database): Promise<void> {
  const shown = await budgetShown(db, 0);
  const spent = shown?.querySelector('[data-budget-spent]');
  expect(spent?.querySelector('[role="note"]')?.textContent).toBe(
    'Budget spent: it starts no hosted run until next month',
  );
  expect(spent?.outerHTML).not.toContain('whitespace-nowrap');
}

describe.skipIf(!testServer)('the persona page budget', () => {
  it('HE-11 shows the month-to-date run cost against the monthly budget', () =>
    withAppDatabase(underBudget));

  it('HE-11 a hosted persona whose budget is spent, a budget of zero included, says it starts no run in a note that wraps', () =>
    withAppDatabase(noBudget));
});
