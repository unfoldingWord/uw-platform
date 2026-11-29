import type { Context } from 'hono';
import { createPageCommandSchema, type Harness } from '@uw/contracts';
import { Button, ButtonLink } from '@uw/ui/components/button.tsx';
import { SelectField, TextAreaField, TextField } from '@uw/ui/components/field.tsx';
import { Note } from '@uw/ui/components/note.tsx';
import { ChoiceCards, type CardChoice } from '@uw/ui/components/segmented-control.tsx';
import { reasonText } from '@uw/ui/components/text.ts';
import { FormActions, FormShape } from '@uw/ui/shapes/form.tsx';
import type { AppEnv } from '../../deps.ts';
import { slugFor } from '../../pages/copy.ts';
import { createPage } from '../../pages/store.ts';
import { renderScreen, screenKernel, screenRefusal, type ScreenKernel } from '../parts/frame.tsx';
import { areaLabel, moduleCodes, pageNames } from '../parts/names.ts';
import { idParam } from '../parts/params.ts';
import { itemPath, measuresPath, newDashboardPath } from '../parts/paths.ts';

const SCOPE = 'new-dashboard';
const NAME_LIMIT = 120;
const ASK_LIMIT = 4000;
export const DASHBOARD_REQUEST_TAG = 'dashboard-request';

const contexts: readonly CardChoice[] = [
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
  contexts.map((choice) => [choice.value, `${choice.label}: ${choice.summary}`]),
);

type Typed = {
  readonly name: string;
  readonly ask: string;
  readonly context: string;
  readonly harnessId: string;
};
type Shown = {
  readonly typed: Typed;
  readonly workflows: readonly Harness[];
  readonly refused: string | null;
};

const blank: Typed = { name: '', ask: '', context: 'organization', harnessId: '' };

const askHint =
  'Say what the dashboard should answer and for whom. The agent finds measures that already answer it, writes any that are missing, and drafts the dashboard.';
const workflowHint =
  'The request becomes an item in this workflow, for the agents that work it. Its area decides who can read the request.';
const noWorkflowWords =
  'You can’t add work to a workflow yet, so there is no agent to send this to. Ask an admin of the area your work belongs to for access.';
const nextWords =
  'Each measure and dashboard the agent saves lands as suggested. You run the trial and activate them; nothing is shown on other pages until you do.';

function refusalText(reason: string): string {
  if (reason === 'name') return 'Not sent: A dashboard needs a name.';
  if (reason === 'ask') return 'Not sent: Say what the dashboard should show.';
  if (reason === 'workflow') return 'Not sent: Pick a workflow you can add work to.';
  return `Not sent: ${reasonText(reason)}.`;
}

function workflowChoices(workflows: readonly Harness[]) {
  return workflows.map((harness) => ({
    value: harness.id,
    label: `${harness.title} (${areaLabel(harness.jdArea)})`,
  }));
}

function RequestFields(props: { readonly shown: Shown }) {
  const { typed, workflows } = props.shown;
  return (
    <>
      <TextAreaField
        name="ask"
        label="What should this dashboard show?"
        scope={SCOPE}
        maxLength={ASK_LIMIT}
        rows={8}
        value={typed.ask}
        hint={askHint}
      />
      <TextField
        name="name"
        label="Name"
        scope={SCOPE}
        value={typed.name}
        required
        maxLength={NAME_LIMIT}
        placeholder="Translation progress by program"
      />
      <ChoiceCards
        name="context"
        legend="Context"
        hint="Context picks which resources the panels count. It never widens what anyone may read."
        choices={contexts}
        selected={typed.context}
      />
      <SelectField
        name="harnessId"
        label="Send to"
        scope={SCOPE}
        choices={workflowChoices(workflows)}
        selected={typed.harnessId}
        hint={workflowHint}
      />
    </>
  );
}

function RequestForm(props: { readonly shown: Shown }) {
  return (
    <form method="post" action={newDashboardPath()} class="flex flex-col gap-5">
      <input type="hidden" name="requestId" value={crypto.randomUUID()} />
      {props.shown.refused === null ? null : <Note>{refusalText(props.shown.refused)}</Note>}
      <RequestFields shown={props.shown} />
      <p class="m-0 text-sm text-text-2">{nextWords}</p>
      <FormActions>
        <ButtonLink href={measuresPath()} variant="ghost">
          Cancel
        </ButtonLink>
        <Button type="submit" variant="primary" icon="chart-column">
          Build dashboard
        </Button>
      </FormActions>
    </form>
  );
}

async function workflowsOf(screen: ScreenKernel): Promise<readonly Harness[]> {
  const { cards } = await screen.kernel.views.queues(screen.caller, { at: screen.at });
  return cards.map((card) => card.harness);
}

async function render(
  c: Context<AppEnv>,
  screen: ScreenKernel,
  typed: Typed,
  refused: string | null,
): Promise<Response> {
  const workflows = await workflowsOf(screen);
  const spec = {
    title: pageNames.newDashboard,
    current: measuresPath(),
    code: moduleCodes.measures,
    crumbs: [
      { label: pageNames.measures, href: measuresPath() },
      { label: pageNames.newDashboard },
    ],
  };
  return renderScreen(
    c,
    spec,
    <FormShape
      head={{
        eyebrow: pageNames.measures,
        title: pageNames.newDashboard,
        lede: 'Describe what you want to see. An agent builds the dashboard and the measures behind it, and you trial and activate them.',
      }}
    >
      {workflows.length === 0 ? (
        <Note>{noWorkflowWords}</Note>
      ) : (
        <RequestForm shown={{ typed, workflows, refused }} />
      )}
    </FormShape>,
  );
}

export async function newDashboardScreen(c: Context<AppEnv>): Promise<Response> {
  const screen = screenKernel(c);
  if (screen === null) return screenRefusal(c);
  return render(c, screen, blank, null);
}

function text(value: unknown, limit: number): string {
  return typeof value === 'string' ? value.trim().slice(0, limit) : '';
}

function typedFrom(posted: Record<string, unknown>): Typed {
  const context = text(posted['context'], 20);
  return {
    name: text(posted['name'], NAME_LIMIT),
    ask: text(posted['ask'], ASK_LIMIT),
    context: contextWords.has(context) ? context : blank.context,
    harnessId: idParam(text(posted['harnessId'], 40)) ?? '',
  };
}

function requestBody(typed: Pick<Typed, 'ask' | 'context'>): string {
  return [
    '## What it should show',
    '',
    typed.ask,
    '',
    '## Context',
    '',
    contextWords.get(typed.context) ?? '',
    '',
    '## How to build it',
    '',
    'Build it with save_measure and save_dashboard; their descriptions in the tool list give the flow. Ask the person who filed this for anything you cannot find. Running the trial and activating are theirs.',
  ].join('\n');
}

function missingOf(typed: Typed, workflows: readonly Harness[]): string | null {
  if (typed.ask === '') return 'ask';
  if (typed.name === '') return 'name';
  if (!workflows.some((harness) => harness.id === typed.harnessId)) return 'workflow';
  return null;
}

function requestPage(posted: Record<string, unknown>, typed: Typed, harness: Harness) {
  const pageId = crypto.randomUUID();
  const title = `Dashboard request: ${typed.name}`;
  return createPageCommandSchema.safeParse({
    command: 'create_page',
    requestId: posted['requestId'],
    pageId,
    type: 'knowledge',
    jdArea: harness.jdArea,
    slug: slugFor(title, pageId),
    title,
    parentId: null,
    frontmatter: { jd_category: harness.jdArea.slice(0, 2), tags: [DASHBOARD_REQUEST_TAG] },
    bodyMd: requestBody(typed),
    status: 'active',
  });
}

export async function requestFromForm(c: Context<AppEnv>): Promise<Response> {
  const screen = screenKernel(c);
  const database = c.get('database');
  if (screen === null || database === null) return screenRefusal(c);
  const posted = await c.req.parseBody();
  const typed = typedFrom(posted);
  const workflows = await workflowsOf(screen);
  const missing = missingOf(typed, workflows);
  const harness = workflows.find((each) => each.id === typed.harnessId);
  if (missing !== null || harness === undefined) return render(c, screen, typed, missing);
  const command = requestPage(posted, typed, harness);
  if (!command.success) return render(c, screen, typed, 'malformed_command');
  const { actor, traceId } = screen.caller;
  const made = await createPage(database.db, actor, command.data, traceId, screen.at);
  if (!made.ok) return render(c, screen, typed, made.reason);
  const caller = { ...screen.caller, requestId: command.data.requestId };
  const enqueued = await screen.kernel.items.enqueue(caller, {
    harnessId: harness.id,
    title: made.page.title,
    pageId: made.page.id,
    priority: null,
    due: null,
    delegationId: null,
  });
  if (enqueued.status === 'error') return render(c, screen, typed, enqueued.reason);
  return c.redirect(itemPath(harness.id, enqueued.value.itemId), 303);
}
