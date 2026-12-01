import type { Harness, ItemState, Page } from '@uw/contracts';
import type { CardChoice } from '@uw/ui/components/segmented-control.tsx';
import { fieldsOf, shownField, type Posted } from './form-fields.ts';

export const NAME_LIMIT = 120;
export const ASK_LIMIT = 4000;
export const DASHBOARD_REQUEST_TAG = 'dashboard-request';
const ID_LENGTH = 36;

export const dashboardContexts: readonly CardChoice[] = [
  {
    value: 'organization',
    label: 'Whole organization',
    detail: 'Every resource',
    summary: 'Every website or app the reader may read.',
  },
  {
    value: 'page',
    label: 'A portfolio, program or project',
    detail: 'Name it in the request',
    summary: 'The resources that serve one page, and its descendants if you say so.',
  },
  {
    value: 'host',
    label: 'The page it is shown on',
    detail: 'A report card',
    summary: 'Shown on each page its resources serve, with that page as its context.',
  },
];

const contextWords: ReadonlyMap<string, string> = new Map(
  dashboardContexts.map((choice) => [choice.value, `${choice.label}: ${choice.summary}`]),
);

export type DashboardTyped = {
  readonly name: string;
  readonly ask: string;
  readonly context: string;
  readonly harnessId: string;
};

export type DashboardPosted =
  | { readonly ok: true; readonly requestId: string; readonly typed: DashboardTyped }
  | { readonly ok: false; readonly typed: DashboardTyped };

const limits = {
  requestId: ID_LENGTH,
  name: NAME_LIMIT,
  ask: ASK_LIMIT,
  context: 20,
  harnessId: ID_LENGTH,
} as const;

export function postedRequest(posted: Posted): DashboardPosted {
  const read = fieldsOf<keyof typeof limits>(posted, limits);
  if (!read.ok) {
    const typed = {
      name: shownField(posted, 'name'),
      ask: shownField(posted, 'ask'),
      context: shownField(posted, 'context'),
      harnessId: shownField(posted, 'harnessId'),
    };
    return { ok: false, typed };
  }
  const { requestId, ...typed } = read.values;
  return { ok: true, requestId, typed };
}

export function requestProblem(
  typed: DashboardTyped,
  workflows: readonly Harness[],
): string | null {
  if (typed.ask === '') return 'ask';
  if (typed.name === '') return 'name';
  if (!contextWords.has(typed.context)) return 'context';
  if (!workflows.some((harness) => harness.id === typed.harnessId)) return 'workflow';
  return null;
}

export function requestTitle(typed: DashboardTyped): string {
  return `Dashboard request: ${typed.name}`;
}

export function requestBody(typed: DashboardTyped, harness: Harness): string {
  return [
    '## What it should show',
    '',
    typed.ask,
    '',
    '## Context',
    '',
    contextWords.get(typed.context) ?? '',
    '',
    '## Filed for',
    '',
    `The workflow ${harness.title}.`,
    '',
    '## How to build it',
    '',
    'Build it with save_measure and save_dashboard; their descriptions in the tool list give the flow. Ask the person who filed this for anything you cannot find. Running the trial and activating are theirs.',
  ].join('\n');
}

function tagsOf(page: Page): readonly unknown[] {
  const tags: unknown = page.frontmatter['tags'];
  return Array.isArray(tags) ? tags : [];
}

export function isThisRequest(page: Page, typed: DashboardTyped, harness: Harness): boolean {
  return (
    page.type === 'knowledge' &&
    page.jdArea === harness.jdArea &&
    page.title === requestTitle(typed) &&
    page.bodyMd === requestBody(typed, harness) &&
    tagsOf(page).includes(DASHBOARD_REQUEST_TAG)
  );
}

export function isThisItem(item: ItemState, page: Page, harness: Harness): boolean {
  return item.harnessId === harness.id && item.pageId === page.id;
}

const refusalWords: ReadonlyMap<string, string> = new Map(
  Object.entries({
    ask: 'Say what the dashboard should show.',
    name: 'A dashboard needs a name.',
    context: 'Pick a context from the list.',
    workflow: 'Pick a workflow from the list.',
    field: 'A field was sent twice or is too long. Check the form and send it again.',
    replayed:
      'This form was already used for a different request or workflow. The form below is a fresh one; send it again.',
  }),
);

export function requestRefusalWords(reason: string): string | null {
  return refusalWords.get(reason) ?? null;
}
