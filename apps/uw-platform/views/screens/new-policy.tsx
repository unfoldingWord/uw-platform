import type { Context } from 'hono';
import { createPageCommandSchema, jdAreaSchema } from '@uw/contracts';
import { can } from '@uw/core/acl';
import { formatDate, isoDateSchema } from '@uw/core/dates';
import type { Principal } from '@uw/core/principal';
import type { Database } from '@uw/db/client';
import { Button, ButtonLink } from '@uw/ui/components/button.tsx';
import { SelectField, TextAreaField, TextField } from '@uw/ui/components/field.tsx';
import { Note } from '@uw/ui/components/note.tsx';
import { ChoiceCards, type CardChoice } from '@uw/ui/components/segmented-control.tsx';
import { reasonText } from '@uw/ui/components/text.ts';
import { FormActions, FormShape } from '@uw/ui/shapes/form.tsx';
import type { AppEnv } from '../../deps.ts';
import { slugFor } from '../../pages/copy.ts';
import { policyList, policyTargets, type PolicyTarget } from '../../pages/policy-reading.ts';
import { createPage } from '../../pages/store.ts';
import { renderScreen, screenKernel, screenRefusal, type ScreenKernel } from '../parts/frame.tsx';
import { areaLabel, everyArea, moduleCodes, pageNames } from '../parts/names.ts';
import { idParam } from '../parts/params.ts';
import { pagePath, newPolicyPath, wikiPath, wikiPoliciesPath } from '../parts/paths.ts';
import { levelWords } from '../parts/policy-facts.tsx';

const SCOPE = 'new-policy';
const TITLE_LIMIT = 200;
const BODY_LIMIT = 20000;
const DATE_LENGTH = 10;

const enforcements: readonly CardChoice[] = [
  {
    value: 'required',
    label: 'Required',
    detail: 'Holds below',
    summary: 'Holds below whatever a lower policy says. Nothing beneath it can replace it.',
  },
  {
    value: 'default',
    label: 'Default',
    detail: 'May be replaced',
    summary: 'Holds unless a policy at a lower level supersedes it.',
  },
  {
    value: 'template',
    label: 'Template',
    detail: 'Copied, not bound',
    summary: 'Binds nothing until it is copied into what is made from it.',
  },
];

const enforcementValues: ReadonlySet<string> = new Set(enforcements.map((each) => each.value));

const bodyStart = '## Purpose\n\n\n\n## What it requires\n\n';

type Typed = {
  readonly title: string;
  readonly jdArea: string;
  readonly appliesTo: string;
  readonly enforcement: string;
  readonly from: string;
  readonly until: string;
  readonly supersedes: string;
  readonly bodyMd: string;
};
type Choice = { readonly value: string; readonly label: string };
type Options = {
  readonly areas: readonly string[];
  readonly targets: readonly PolicyTarget[];
  readonly policies: readonly Choice[];
};
type Shown = { readonly typed: Typed; readonly options: Options; readonly refused: string | null };

const notEditorWords =
  'Only an editor of an area can write a policy in it. Ask an admin of the area your work belongs to.';

function refusalText(reason: string): string {
  if (reason === 'title') return 'Not saved: A policy needs a title.';
  if (reason === 'dates') {
    return 'Not saved: Give the dates year first, as in 2027-01-01, and end after the start.';
  }
  return `Not saved: ${reasonText(reason)}.`;
}

function targetChoices(targets: readonly PolicyTarget[]): readonly Choice[] {
  return [
    { value: '', label: `Everyone (${levelWords.organization.toLowerCase()})` },
    ...targets.map((target) => ({ value: target.id, label: `${target.title} (${target.type})` })),
  ];
}

function WhereFields(props: { readonly shown: Shown }) {
  const { typed, options } = props.shown;
  return (
    <>
      <SelectField
        name="jdArea"
        label="Area"
        scope={SCOPE}
        choices={options.areas.map((area) => ({ value: area, label: areaLabel(area) }))}
        selected={typed.jdArea}
        hint="Who can read the area can read the policy."
      />
      <SelectField
        name="appliesTo"
        label="Applies to"
        scope={SCOPE}
        choices={targetChoices(options.targets)}
        selected={typed.appliesTo}
        hint="Its level follows from what it applies to: a portfolio, program, project or product, or everyone."
      />
      <ChoiceCards
        name="enforcement"
        legend="Enforcement"
        hint="Required and default bind once the policy is active; a template binds only its copies."
        choices={enforcements}
        selected={typed.enforcement}
      />
    </>
  );
}

function WhenFields(props: { readonly shown: Shown }) {
  const { typed, options } = props.shown;
  return (
    <>
      <TextField
        name="from"
        label="In force from"
        scope={SCOPE}
        value={typed.from}
        required
        maxLength={DATE_LENGTH}
        hint="A date, year first, as in the box."
      />
      <TextField
        name="until"
        label="Until (optional)"
        scope={SCOPE}
        value={typed.until}
        maxLength={DATE_LENGTH}
        hint="Leave it empty for no end."
      />
      <SelectField
        name="supersedes"
        label="Supersedes (optional)"
        scope={SCOPE}
        choices={[{ value: '', label: 'Nothing' }, ...options.policies]}
        selected={typed.supersedes}
        hint="A default above this level that this policy replaces. A required one cannot be replaced."
      />
    </>
  );
}

function PolicyForm(props: { readonly shown: Shown }) {
  const { typed, refused } = props.shown;
  return (
    <form method="post" action={newPolicyPath()} class="flex flex-col gap-5">
      <input type="hidden" name="requestId" value={crypto.randomUUID()} />
      {refused === null ? null : <Note>{refusalText(refused)}</Note>}
      <TextField
        name="title"
        label="Title"
        scope={SCOPE}
        value={typed.title}
        required
        maxLength={TITLE_LIMIT}
        placeholder="Translation review sign-off"
      />
      <WhereFields shown={props.shown} />
      <WhenFields shown={props.shown} />
      <TextAreaField
        name="bodyMd"
        label="Policy text"
        scope={SCOPE}
        maxLength={BODY_LIMIT}
        rows={12}
        value={typed.bodyMd}
        hint="Markdown. Once it is saved, the page's editor can change it."
      />
      <FormActions>
        <p class="m-0 mr-auto text-sm text-text-3">
          It saves as a draft and binds nothing until it is activated from its page.
        </p>
        <ButtonLink href={wikiPoliciesPath()} variant="ghost">
          Cancel
        </ButtonLink>
        <Button type="submit" variant="primary">
          Save draft
        </Button>
      </FormActions>
    </form>
  );
}

function editableAreas(actor: Principal, at: Date): readonly string[] {
  return everyArea().filter((area) => can(actor, 'write', { kind: 'area', area }, at));
}

async function optionsOf(db: Database, screen: ScreenKernel): Promise<Options> {
  const reader = { actor: screen.caller.actor, at: screen.at };
  const listed = await policyList(db, reader);
  return {
    areas: editableAreas(reader.actor, reader.at),
    targets: await policyTargets(db, reader),
    policies: listed
      .filter((policy) => policy.reading.enforcement === 'default')
      .map((policy) => ({ value: policy.page.id, label: policy.page.title })),
  };
}

const spec = {
  title: pageNames.newPolicy,
  current: wikiPath(),
  code: moduleCodes.pages,
  crumbs: [
    { label: pageNames.wiki, href: wikiPath() },
    { label: pageNames.wikiPolicies, href: wikiPoliciesPath() },
    { label: pageNames.newPolicy },
  ],
};

async function render(
  c: Context<AppEnv>,
  screen: ScreenKernel,
  db: Database,
  typed: Typed,
  refused: string | null,
): Promise<Response> {
  const options = await optionsOf(db, screen);
  const chosen = typed.jdArea === '' ? { ...typed, jdArea: options.areas[0] ?? '' } : typed;
  return renderScreen(
    c,
    spec,
    <FormShape
      head={{
        eyebrow: pageNames.wikiPolicies,
        title: pageNames.newPolicy,
        lede: 'Say what the policy binds, at what level, and how strictly.',
      }}
    >
      {options.areas.length === 0 ? (
        <Note>{notEditorWords}</Note>
      ) : (
        <PolicyForm shown={{ typed: chosen, options, refused }} />
      )}
    </FormShape>,
  );
}

function blankAt(at: Date): Typed {
  return {
    title: '',
    jdArea: '',
    appliesTo: '',
    enforcement: 'default',
    from: formatDate(at),
    until: '',
    supersedes: '',
    bodyMd: bodyStart,
  };
}

export async function newPolicyScreen(c: Context<AppEnv>): Promise<Response> {
  const screen = screenKernel(c);
  const database = c.get('database');
  if (screen === null || database === null) return screenRefusal(c);
  return render(c, screen, database.db, blankAt(screen.at), null);
}

function text(value: unknown, limit: number): string {
  return typeof value === 'string' ? value.trim().slice(0, limit) : '';
}

function typedFrom(posted: Record<string, unknown>): Typed {
  const enforcement = text(posted['enforcement'], 20);
  const body = posted['bodyMd'];
  return {
    title: text(posted['title'], TITLE_LIMIT),
    jdArea: text(posted['jdArea'], 5),
    appliesTo: idParam(text(posted['appliesTo'], 40)) ?? '',
    enforcement: enforcementValues.has(enforcement) ? enforcement : 'default',
    from: text(posted['from'], DATE_LENGTH),
    until: text(posted['until'], DATE_LENGTH),
    supersedes: idParam(text(posted['supersedes'], 40)) ?? '',
    bodyMd: typeof body === 'string' ? body.slice(0, BODY_LIMIT) : '',
  };
}

function isDate(text: string): boolean {
  return isoDateSchema.safeParse(text).success;
}

function datesAreFine(typed: Typed): boolean {
  if (!isDate(typed.from)) return false;
  return typed.until === '' || (isDate(typed.until) && typed.until > typed.from);
}

function policyCommand(posted: Record<string, unknown>, typed: Typed) {
  const pageId = crypto.randomUUID();
  return createPageCommandSchema.safeParse({
    command: 'create_page',
    requestId: posted['requestId'],
    pageId,
    type: 'policy',
    jdArea: typed.jdArea,
    slug: slugFor(typed.title, pageId),
    title: typed.title,
    parentId: null,
    frontmatter: {
      enforcement: typed.enforcement,
      applies_to: typed.appliesTo === '' ? null : typed.appliesTo,
      supersedes: typed.supersedes === '' ? [] : [typed.supersedes],
      effective_from: typed.from,
      effective_until: typed.until === '' ? null : typed.until,
    },
    bodyMd: typed.bodyMd,
    status: 'draft',
  });
}

export async function policyFromForm(c: Context<AppEnv>): Promise<Response> {
  const screen = screenKernel(c);
  const database = c.get('database');
  if (screen === null || database === null) return screenRefusal(c);
  const posted = await c.req.parseBody();
  const typed = typedFrom(posted);
  const refuse = (reason: string) => render(c, screen, database.db, typed, reason);
  if (typed.title === '') return refuse('title');
  if (!datesAreFine(typed)) return refuse('dates');
  if (!jdAreaSchema.safeParse(typed.jdArea).success) return refuse('malformed_command');
  const command = policyCommand(posted, typed);
  if (!command.success) return refuse('malformed_command');
  const { actor, traceId } = screen.caller;
  const made = await createPage(database.db, actor, command.data, traceId, screen.at);
  if (!made.ok) return refuse(made.reason);
  return c.redirect(`${pagePath(made.page.id)}?saved=${String(made.page.version)}`, 303);
}
