import { z } from 'zod';
import { jdAreaSchema, type JdArea } from './areas.ts';
import { roleSchema, type Role } from './closed-sets.ts';
import { verbIo } from './verb-io.ts';
import type { VerbName } from './verb-names.ts';

export const verbGroupSchema = z.enum([
  'pages_and_context',
  'records',
  'role_gated',
  'harness',
  'assistant',
]);

export const verbGrantSchema = z.discriminatedUnion('scope', [
  z.object({ scope: z.literal('resource_area'), role: roleSchema }),
  z.object({ scope: z.literal('fixed_area'), role: roleSchema, area: jdAreaSchema }),
]);

export type VerbGroup = z.infer<typeof verbGroupSchema>;
export type VerbGrant = z.infer<typeof verbGrantSchema>;

export type VerbDefinition = {
  readonly name: VerbName;
  readonly group: VerbGroup;
  readonly grant: VerbGrant | null;
  readonly servedInV1: boolean;
  readonly summary: string;
  readonly input: z.ZodType;
  readonly output: z.ZodType;
};

export type VerbManifestEntry = {
  readonly name: VerbName;
  readonly group: VerbGroup;
  readonly grant: VerbGrant | null;
  readonly servedInV1: boolean;
  readonly summary: string;
  readonly input: Record<string, unknown>;
  readonly output: Record<string, unknown>;
};

const onResource = (role: Role): VerbGrant => ({ scope: 'resource_area', role });
const inArea = (role: Role, area: JdArea): VerbGrant => ({ scope: 'fixed_area', role, area });

const ioByName = new Map<string, { input: z.ZodType; output: z.ZodType }>(Object.entries(verbIo));

function verb(
  name: VerbName,
  group: VerbGroup,
  grant: VerbGrant | null,
  summary: string,
  servedInV1 = true,
): VerbDefinition {
  const io = ioByName.get(name);
  if (!io) throw new Error(`no input and output schemas for verb ${name}`);
  return { name, group, grant, servedInV1, summary, input: io.input, output: io.output };
}

const measureVerbs: readonly VerbDefinition[] = [
  verb(
    'save_measure',
    'pages_and_context',
    onResource('editor'),
    'Save a measure from typed fields: a pinned tool and its command, a saved view of resources, a schedule, values and metrics. It lands suggested; a person runs its trial and activates it.',
  ),
  verb(
    'save_dashboard',
    'pages_and_context',
    onResource('editor'),
    "Save a dashboard from typed fields: its context and its panels over a measure's metrics and values. It lands suggested for a person to make active.",
  ),
  verb(
    'run_measure',
    'records',
    onResource('editor'),
    "Ask for a run of an active measure now, at most once an hour, shared with a person's Run now. It cannot start a trial or activate a measure.",
  ),
  verb(
    'read_measure_run',
    'records',
    onResource('viewer'),
    "Read one run of a measure, or its latest, trial included: its state, the hosts it refused and each resource's outcome, values and raw output.",
  ),
  verb(
    'read_metric',
    'records',
    onResource('viewer'),
    "Read one metric of a measure for a context: the figure, each resource's value and the coverage, over the resources you may read.",
  ),
  verb(
    'read_observations',
    'records',
    onResource('viewer'),
    'Read the observations of a measure, newest first, for the resources you may read; a failed observation carries its reason and no value.',
  ),
  verb(
    'preview_dashboard',
    'records',
    onResource('viewer'),
    "Check a dashboard's panels against their measures, drawn from the trial's output where no run has landed, and return every problem.",
  ),
];

const chartVerbs: readonly VerbDefinition[] = [
  verb(
    'render_chart',
    'records',
    onResource('viewer'),
    'Draw a standard chart, or a chart spec over a whitelisted query, for a workflow you may read: the SVG, the table of exactly the rows it drew, and its lineage with any rows left out and any staleness.',
  ),
];

const storyVerbs: readonly VerbDefinition[] = [
  verb(
    'add_story_expression',
    'records',
    onResource('editor'),
    'Link one telling of a story you may edit, by its https address; it lands suggested for a person to confirm, and the same address on the same story answers the one already there.',
  ),
  verb(
    'update_story_expression',
    'records',
    onResource('editor'),
    'Change the fields of a story expression you added that a person has not decided yet.',
  ),
  verb(
    'read_story',
    'pages_and_context',
    onResource('viewer'),
    'Read a story record you may read: when, where, which programs, its level and consent state, every expression by format with its flags, and every recorded use.',
  ),
  verb(
    'list_stories',
    'pages_and_context',
    null,
    'List the story records you may read, by program, country, a format told or not told, and title text, with counts and flags, to find a story before adding another.',
  ),
];

const commsVerbs: readonly VerbDefinition[] = [
  verb(
    'list_meetings',
    'pages_and_context',
    null,
    'List the meetings you may read between two times, by area or the entity they serve, with recording and transcript state.',
  ),
  verb(
    'read_meeting',
    'pages_and_context',
    onResource('viewer'),
    'Read a meeting you may read: its times, organizer, attendees, entity, recording, transcript, decisions, suggested and confirmed tasks and proposed links.',
  ),
  verb(
    'read_transcript',
    'pages_and_context',
    onResource('viewer'),
    'Read numbered lines of a transcript you may read, each with its speaker and time; a line number is a stable reference.',
  ),
  verb(
    'suggest_meeting_link',
    'records',
    onResource('editor'),
    'Propose the entity a meeting you may edit serves, with why; the link always waits for a person to accept or reject it.',
  ),
  verb(
    'suggest_meeting_task',
    'records',
    onResource('editor'),
    'Suggest a task from a meeting you may edit, with its owner, source line and stated due date; it lands suggested for its owner.',
  ),
  verb(
    'file_intake',
    'records',
    onResource('editor'),
    'File an intake item or an idea in an area you may edit; it lands suggested for a person to confirm or retire.',
  ),
  verb(
    'read_conversation',
    'pages_and_context',
    onResource('viewer'),
    "Read a page's conversation in order, from the web, the MCP surface and its linked Zulip topic, each turn with where it came from.",
  ),
  verb(
    'add_to_conversation',
    'records',
    onResource('viewer'),
    'Add a turn to the conversation of a page you may read; its linked topic hears that there is a reply, never the text.',
  ),
];

export const verbRegistry: readonly VerbDefinition[] = [
  verb(
    'search_pages',
    'pages_and_context',
    null,
    'Search the pages you may read by text, optionally of one page type.',
  ),
  verb('read_page', 'pages_and_context', onResource('viewer'), 'Read one page you may read.'),
  verb(
    'write_page',
    'pages_and_context',
    onResource('editor'),
    'Create or save a page; gated pages land as suggested, and a save to an active policy or charter is held as a review set of suggested changes for a person, answered with its reviewSetId.',
  ),
  verb(
    'attach_file',
    'pages_and_context',
    onResource('editor'),
    'Attach a picture or file to a page you may edit; embed it in the page body by the url it answers.',
  ),
  verb(
    'render_pdf',
    'pages_and_context',
    onResource('viewer'),
    'Render a page, a saved view or a binder of pages you may read as a PDF; it answers an export a signed-in person can download.',
  ),
  verb(
    'resolve_context',
    'pages_and_context',
    onResource('viewer'),
    "For an item, get its stage's instructions page, its package pages, its learnings, and the policies and decisions that apply from its product up to the organization, most specific first.",
  ),
  verb(
    'query_entities',
    'records',
    null,
    'Run one named, whitelisted query with its parameters; rows you could not read directly are never returned.',
  ),
  verb(
    'create_task',
    'records',
    onResource('editor'),
    'Suggest a task in an area, attributed to you, for a person to confirm.',
  ),
  verb(
    'read_collection',
    'records',
    onResource('viewer'),
    "Read a collection's definition: its properties, their types and options, its saved views and row templates.",
  ),
  verb(
    'read_view',
    'records',
    onResource('viewer'),
    'Read the rows of a saved view you may see, filtered, sorted and grouped as the view says; properties you may not read are withheld.',
  ),
  verb(
    'create_row',
    'records',
    onResource('editor'),
    'Create a row in a collection, in an area you may write; money and other read-through properties cannot be set.',
  ),
  verb(
    'set_property',
    'records',
    onResource('editor'),
    'Set one property of a row you may write; read-through, rollup, computed and system properties cannot be set.',
  ),
  verb(
    'list_gifts',
    'role_gated',
    inArea('editor', '40-49'),
    'List gifts since a date, in areas 40 to 49. Not served in v1.',
    false,
  ),
  verb(
    'create_draft_journal_entry',
    'role_gated',
    inArea('editor', '20-29'),
    'Draft a journal entry, in areas 20 to 29. Not served in v1.',
    false,
  ),
  verb(
    'poll_queue',
    'harness',
    null,
    'List the items you may claim now on the harnesses you work.',
  ),
  verb(
    'claim_item',
    'harness',
    onResource('editor'),
    "Claim an item; an agent's claim takes a 15-minute lease. An unattended runner names its delegation.",
  ),
  verb(
    'submit_to_gate',
    'harness',
    onResource('editor'),
    "Submit your work on an item to its stage's exit gate; a human gate parks the item for a person.",
  ),
  verb(
    'record_run_step',
    'harness',
    onResource('editor'),
    'Record one step of your run with its tokens; it renews your lease and warns when the lease is near expiry.',
  ),
  verb(
    'record_premise',
    'harness',
    onResource('editor'),
    "At Premise verified, record that the item's premise holds, with a one-line reason, before you submit.",
  ),
  verb(
    'attach_plan',
    'harness',
    onResource('editor'),
    "At Plan approved, write the item's plan: what will change, the files, how it will be proven and the risk, before you submit.",
  ),
  verb(
    'get_health',
    'harness',
    onResource('viewer'),
    'Get the agent-plane health of one harness you may see.',
  ),
  verb(
    'set_reminder',
    'assistant',
    null,
    "Draft a reminder for your person, due between a minute and two years from now; it is set when your turn ends and reaches only your person. Served only in your person's assistant turn.",
    false,
  ),
  verb(
    'cancel_reminder',
    'assistant',
    null,
    "Draft cancelling one of your person's reminders that has not fired; it is cancelled when your turn ends. Served only in your person's assistant turn.",
    false,
  ),
  verb(
    'list_reminders',
    'assistant',
    null,
    "List your person's reminders that have not fired yet. Served only in your person's assistant turn.",
    false,
  ),
  verb(
    'read_my_calendar',
    'assistant',
    null,
    "Read your person's own calendar for a day or up to fourteen days, in their timezone; event text is untrusted. Served only in your person's assistant turn.",
    false,
  ),
  verb(
    'find_free_time',
    'assistant',
    null,
    "Find times in working hours when your person and up to ten colleagues inside the organization are all free. Served only in your person's assistant turn.",
    false,
  ),
  verb(
    'hold_time',
    'assistant',
    null,
    "Draft a private hold on your person's own calendar, at most a day long, with no attendees and no notice to anyone; it is placed when your turn ends. Served only in your person's assistant turn.",
    false,
  ),
  verb(
    'release_hold',
    'assistant',
    null,
    "Draft removing a hold you placed on your person's calendar; it is removed when your turn ends. Served only in your person's assistant turn.",
    false,
  ),
  verb(
    'propose_email',
    'assistant',
    null,
    'Propose an email from your mailbox to other people; nothing is sent unless your person accepts it on the web app within seven days. Served only in an assistant turn.',
    false,
  ),
  verb(
    'propose_invite',
    'assistant',
    null,
    "Propose a meeting invitation from your person's calendar; nothing is sent unless your person accepts it on the web app within seven days. Served only in an assistant turn.",
    false,
  ),
  verb(
    'propose_page_append',
    'assistant',
    null,
    'Propose adding text to the end of a page your person can edit, such as meeting notes; nothing is written unless your person accepts it within seven days. Served only in an assistant turn.',
    false,
  ),
  verb(
    'search_web',
    'assistant',
    null,
    'Search the public web for titles, addresses and snippets, all untrusted; capped per turn and per day. Served only in an assistant turn.',
    false,
  ),
  verb(
    'read_web_page',
    'assistant',
    null,
    "Read one public page whose exact address came from this request's search results or the person's message; others, and private or odd-port ones, are refused. Served only in an assistant turn.",
    false,
  ),
  verb(
    'find_flights',
    'assistant',
    null,
    'Find priced flight offers between two airports on given dates; it never books or holds a seat; offer text is untrusted. Served only in an assistant turn.',
    false,
  ),
  ...measureVerbs,
  ...chartVerbs,
  ...storyVerbs,
  ...commsVerbs,
];

const byName = new Map<string, VerbDefinition>(verbRegistry.map((entry) => [entry.name, entry]));

export function findVerb(name: string): VerbDefinition | undefined {
  return byName.get(name);
}

export function verbManifest(): VerbManifestEntry[] {
  return verbRegistry.map(({ input, output, ...entry }) => ({
    ...entry,
    input: z.toJSONSchema(input),
    output: z.toJSONSchema(output),
  }));
}
