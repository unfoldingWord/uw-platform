import type { Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { createPageCommandSchema } from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import { readSkillFile, type SkillFileRead } from '@uw/harness';
import { Button, ButtonLink } from '@uw/ui/components/button.tsx';
import { FileField, SelectField, TextAreaField } from '@uw/ui/components/field.tsx';
import { Note } from '@uw/ui/components/note.tsx';
import { reasonText } from '@uw/ui/components/text.ts';
import { FormActions, FormShape } from '@uw/ui/shapes/form.tsx';
import type { AppEnv } from '../../deps.ts';
import { slugFor } from '../../pages/copy.ts';
import { createPage } from '../../pages/store.ts';
import { renderScreen, screenKernel, screenRefusal, type ScreenKernel } from '../parts/frame.tsx';
import { areaLabel, everyArea, moduleCodes, pageNames } from '../parts/names.ts';
import { newSkillPath, pagePath, wikiPath } from '../parts/paths.ts';

const SCOPE = 'new-skill';
const FILE_LIMIT = 1_000_000;
const BODY_LIMIT = 2 * FILE_LIMIT + 64 * 1024;
const TOO_LARGE = 'file_too_large';

type Typed = { readonly jdArea: string; readonly skillMd: string };
type Refused = { readonly reason: string; readonly fields: readonly string[] };
type Shown = {
  readonly typed: Typed;
  readonly areas: readonly string[];
  readonly refused: Refused | null;
};

const notEditorWords =
  'Only an editor of an area can add a skill to it. Ask an admin of the area your work belongs to.';

const spec = {
  title: pageNames.newSkill,
  current: wikiPath(),
  code: moduleCodes.pages,
  crumbs: [{ label: pageNames.wiki, href: wikiPath() }, { label: pageNames.newSkill }],
};

function refusalText(refused: Refused): string {
  const named = refused.fields.length === 0 ? '' : `: ${refused.fields.join(', ')}`;
  return `Not saved: ${reasonText(refused.reason)}${named}.`;
}

function SkillForm(props: { readonly shown: Shown }) {
  const { typed, areas, refused } = props.shown;
  return (
    <form
      method="post"
      action={newSkillPath()}
      enctype="multipart/form-data"
      class="flex flex-col gap-5"
    >
      <input type="hidden" name="requestId" value={crypto.randomUUID()} />
      {refused === null ? null : <Note>{refusalText(refused)}</Note>}
      <SelectField
        name="jdArea"
        label="Area"
        scope={SCOPE}
        choices={areas.map((area) => ({ value: area, label: areaLabel(area) }))}
        selected={typed.jdArea}
        hint="Who can read the area can read the skill."
      />
      <TextAreaField
        name="skillMd"
        label="SKILL.md"
        scope={SCOPE}
        maxLength={FILE_LIMIT}
        rows={14}
        value={typed.skillMd}
        hint="Paste the whole file: the frontmatter between --- lines, with only name and description, then the procedure."
      />
      <FileField
        name="upload"
        label="Or upload the file"
        scope={SCOPE}
        accept=".md,text/markdown,text/plain"
        hint="An uploaded file is used instead of pasted text."
      />
      <FormActions>
        <p class="m-0 mr-auto text-sm text-text-3">
          It saves as suggested; agents use it once a person confirms it from its page.
        </p>
        <ButtonLink href={wikiPath()} variant="ghost">
          Cancel
        </ButtonLink>
        <Button type="submit" variant="primary">
          Add skill
        </Button>
      </FormActions>
    </form>
  );
}

function editableAreas(actor: Principal, at: Date): readonly string[] {
  return everyArea().filter((area) => can(actor, 'write', { kind: 'area', area }, at));
}

function render(
  c: Context<AppEnv>,
  screen: ScreenKernel,
  typed: Typed,
  refused: Refused | null,
): Promise<Response> {
  const areas = editableAreas(screen.caller.actor, screen.at);
  const chosen = typed.jdArea === '' ? { ...typed, jdArea: areas[0] ?? '' } : typed;
  return renderScreen(
    c,
    spec,
    <FormShape
      head={{
        eyebrow: pageNames.wiki,
        title: pageNames.newSkill,
        lede: 'Bring in a skill written in the open agent-skills format, from Claude Code or any compliant runner.',
      }}
    >
      {areas.length === 0 ? (
        <Note>{notEditorWords}</Note>
      ) : (
        <SkillForm shown={{ typed: chosen, areas, refused }} />
      )}
    </FormShape>,
  );
}

export function newSkillScreen(c: Context<AppEnv>): Promise<Response> {
  const screen = screenKernel(c);
  if (screen === null) return Promise.resolve(screenRefusal(c));
  return render(c, screen, { jdArea: '', skillMd: '' }, null);
}

async function textOf(posted: Record<string, unknown>): Promise<string | null> {
  const upload = posted['upload'];
  if (upload instanceof File && upload.size > FILE_LIMIT) return null;
  if (upload instanceof File && upload.size > 0) return upload.text();
  const pasted = posted['skillMd'];
  const text = typeof pasted === 'string' ? pasted : '';
  return text.length > FILE_LIMIT ? null : text;
}

function tooLarge(c: Context<AppEnv>): Promise<Response> | Response {
  const screen = screenKernel(c);
  if (screen === null) return screenRefusal(c);
  return render(c, screen, { jdArea: '', skillMd: '' }, { reason: TOO_LARGE, fields: [] });
}

export const skillBodyLimit = bodyLimit({ maxSize: BODY_LIMIT, onError: tooLarge });

type Skill = Extract<SkillFileRead, { ok: true }>;

function skillCommand(requestId: unknown, jdArea: string, skill: Skill) {
  const pageId = crypto.randomUUID();
  return createPageCommandSchema.safeParse({
    command: 'create_page',
    requestId,
    pageId,
    type: 'skill',
    jdArea,
    slug: slugFor(skill.frontmatter.name, pageId),
    title: skill.frontmatter.name,
    parentId: null,
    frontmatter: skill.frontmatter,
    bodyMd: skill.bodyMd,
    status: 'suggested',
  });
}

export async function skillFromForm(c: Context<AppEnv>): Promise<Response> {
  const screen = screenKernel(c);
  const database = c.get('database');
  if (screen === null || database === null) return screenRefusal(c);
  const posted = await c.req.parseBody();
  const jdArea = typeof posted['jdArea'] === 'string' ? posted['jdArea'] : '';
  const text = await textOf(posted);
  if (text === null)
    return render(c, screen, { jdArea, skillMd: '' }, { reason: TOO_LARGE, fields: [] });
  const typed = { jdArea, skillMd: text };
  const refuse = (reason: string, fields: readonly string[] = []) =>
    render(c, screen, typed, { reason, fields });
  const read = readSkillFile(text);
  if (!read.ok) return refuse(read.reason, 'fields' in read ? read.fields : []);
  const command = skillCommand(posted['requestId'], jdArea, read);
  if (!command.success) return refuse('malformed_command');
  const { actor, traceId } = screen.caller;
  const made = await createPage(database.db, actor, command.data, traceId, screen.at);
  if (!made.ok) return refuse(made.reason);
  return c.redirect(`${pagePath(made.page.id)}?saved=${String(made.page.version)}`, 303);
}
