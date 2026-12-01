import type { Context } from 'hono';
import { createPageCommandSchema, type Harness, type Page } from '@uw/contracts';
import { can } from '@uw/core/acl';
import { Button, ButtonLink } from '@uw/ui/components/button.tsx';
import { SelectField, TextAreaField, TextField } from '@uw/ui/components/field.tsx';
import { Note } from '@uw/ui/components/note.tsx';
import { ChoiceCards } from '@uw/ui/components/segmented-control.tsx';
import { reasonText } from '@uw/ui/components/text.ts';
import { FormActions, FormShape } from '@uw/ui/shapes/form.tsx';
import type { AppEnv } from '../../deps.ts';
import { dashboardBuilders } from '../../measures/builders.ts';
import { slugFor } from '../../pages/copy.ts';
import { createPage } from '../../pages/store.ts';
import {
  ASK_LIMIT,
  DASHBOARD_REQUEST_TAG,
  NAME_LIMIT,
  dashboardContexts,
  isThisItem,
  isThisRequest,
  postedRequest,
  requestBody,
  requestProblem,
  requestRefusalWords,
  requestTitle,
  type DashboardTyped,
} from '../parts/dashboard-request.ts';
import { renderScreen, screenKernel, screenRefusal, type ScreenKernel } from '../parts/frame.tsx';
import { areaLabel, moduleCodes, pageNames } from '../parts/names.ts';
import { itemPath, measuresPath, newDashboardPath } from '../parts/paths.ts';

const SCOPE = 'new-dashboard';

type Workflows = { readonly visible: number; readonly eligible: readonly Harness[] };
type Shown = {
  readonly typed: DashboardTyped;
  readonly workflows: readonly Harness[];
  readonly refused: string | null;
  readonly requestId: string;
};
type Showing = {
  readonly typed: DashboardTyped;
  readonly refused: string | null;
  readonly requestId?: string;
};

const blank: DashboardTyped = { name: '', ask: '', context: 'organization', harnessId: '' };

const askHint =
  'Say what the dashboard should answer and for whom. The agent finds measures that already answer it, writes any that are missing, and drafts the dashboard.';
const workflowHint =
  'Only workflows you can add work to whose active agents can save measures and dashboards. The request becomes an item there; its area decides who can read it.';
const noWorkflowWords =
  'You can’t add work to a workflow yet, so there is no agent to send this to. Ask an admin of the area your work belongs to for access.';
const noBuilderWords =
  'None of the workflows you can add work to has an active agent that can save measures and dashboards, so there is no agent to send this to. Ask an admin of a workflow’s area to activate one with save_measure and save_dashboard in its tools.';
const nextWords =
  'Each measure and dashboard the agent saves lands as suggested. You run the trial and activate them; nothing is shown on other pages until you do.';

function refusalText(reason: string): string {
  const words = requestRefusalWords(reason);
  return words === null ? `Not sent: ${reasonText(reason)}.` : `Not sent: ${words}`;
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
        choices={dashboardContexts}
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
      <input type="hidden" name="requestId" value={props.shown.requestId} />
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

async function workflowsOf(c: Context<AppEnv>, screen: ScreenKernel): Promise<Workflows> {
  const { cards } = await screen.kernel.views.queues(screen.caller, { at: screen.at });
  const { actor } = screen.caller;
  const writable = cards
    .map((card) => card.harness)
    .filter((harness) => can(actor, 'write', { kind: 'area', area: harness.jdArea }, screen.at));
  const database = c.get('database');
  const builders =
    database === null
      ? new Set<string>()
      : await dashboardBuilders(
          database.db,
          writable.map((harness) => harness.id),
        );
  return {
    visible: writable.length,
    eligible: writable.filter((harness) => builders.has(harness.id)),
  };
}

function Body(props: { readonly workflows: Workflows; readonly showing: Showing }) {
  const { workflows, showing } = props;
  if (workflows.visible === 0) return <Note>{noWorkflowWords}</Note>;
  if (workflows.eligible.length === 0) return <Note>{noBuilderWords}</Note>;
  const shown = {
    typed: showing.typed,
    refused: showing.refused,
    workflows: workflows.eligible,
    requestId: showing.requestId ?? crypto.randomUUID(),
  };
  return <RequestForm shown={shown} />;
}

async function render(
  c: Context<AppEnv>,
  screen: ScreenKernel,
  showing: Showing,
  known?: Workflows,
): Promise<Response> {
  const workflows = known ?? (await workflowsOf(c, screen));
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
      <Body workflows={workflows} showing={showing} />
    </FormShape>,
  );
}

export async function newDashboardScreen(c: Context<AppEnv>): Promise<Response> {
  const screen = screenKernel(c);
  if (screen === null) return screenRefusal(c);
  return render(c, screen, { typed: blank, refused: null });
}

function requestPage(requestId: string, typed: DashboardTyped, harness: Harness) {
  const pageId = crypto.randomUUID();
  const title = requestTitle(typed);
  return createPageCommandSchema.safeParse({
    command: 'create_page',
    requestId,
    pageId,
    type: 'knowledge',
    jdArea: harness.jdArea,
    slug: slugFor(title, pageId),
    title,
    parentId: null,
    frontmatter: { jd_category: harness.jdArea.slice(0, 2), tags: [DASHBOARD_REQUEST_TAG] },
    bodyMd: requestBody(typed, harness),
    status: 'active',
  });
}

type Filed =
  { readonly ok: true; readonly page: Page } | { readonly ok: false; readonly reason: string };

async function filedPage(
  c: Context<AppEnv>,
  screen: ScreenKernel,
  request: {
    readonly requestId: string;
    readonly typed: DashboardTyped;
    readonly harness: Harness;
  },
): Promise<Filed> {
  const database = c.get('database');
  if (database === null) return { ok: false, reason: 'database_not_configured' };
  const command = requestPage(request.requestId, request.typed, request.harness);
  if (!command.success) return { ok: false, reason: 'malformed_command' };
  const { actor, traceId } = screen.caller;
  const made = await createPage(database.db, actor, command.data, traceId, screen.at);
  if (!made.ok) return { ok: false, reason: made.reason };
  if (!isThisRequest(made.page, request.typed, request.harness)) {
    return { ok: false, reason: 'replayed' };
  }
  return { ok: true, page: made.page };
}

export async function requestFromForm(c: Context<AppEnv>): Promise<Response> {
  const screen = screenKernel(c);
  if (screen === null || c.get('database') === null) return screenRefusal(c);
  const posted = postedRequest(await c.req.parseBody({ all: true }));
  const { typed } = posted;
  const workflows = await workflowsOf(c, screen);
  const refuse = (reason: string, requestId?: string) =>
    render(c, screen, { typed, refused: reason, ...(requestId ? { requestId } : {}) }, workflows);
  if (!posted.ok) return refuse('field');
  const problem = requestProblem(typed, workflows.eligible);
  const harness = workflows.eligible.find((each) => each.id === typed.harnessId);
  if (problem !== null || harness === undefined) return refuse(problem ?? 'workflow');
  const { requestId } = posted;
  const filed = await filedPage(c, screen, { requestId, typed, harness });
  if (!filed.ok) return refuse(filed.reason);
  const enqueued = await screen.kernel.items.enqueue(
    { ...screen.caller, requestId },
    {
      harnessId: harness.id,
      title: filed.page.title,
      pageId: filed.page.id,
      priority: null,
      due: null,
      delegationId: null,
    },
  );
  if (enqueued.status === 'error') return refuse(enqueued.reason, requestId);
  if (!isThisItem(enqueued.value, filed.page, harness)) return refuse('replayed');
  return c.redirect(itemPath(harness.id, enqueued.value.itemId), 303);
}
