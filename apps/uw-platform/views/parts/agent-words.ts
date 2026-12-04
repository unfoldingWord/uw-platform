import {
  FORBIDDEN_ACTIONS,
  FORBIDDEN_VERBS,
  verbRegistry,
  type CapabilityWord,
  type Engine,
  type RunShape,
} from '@uw/contracts';
import type { ActivationCheckKey } from '@uw/harness';

export type ActionWords = {
  readonly name: string;
  readonly label: string;
  readonly detail: string;
};
export type ActionGroup = { readonly title: string; readonly actions: readonly ActionWords[] };

const action = (name: string, label: string, detail = ''): ActionWords => ({
  name,
  label,
  detail,
});

export const actionGroups: readonly ActionGroup[] = [
  {
    title: 'Pages and context',
    actions: [
      action('search_pages', 'Search pages', 'Find pages it may read.'),
      action('read_page', 'Read a page', 'One page it may read.'),
      action(
        'write_page',
        'Write or update a page',
        'Learning, skill and agent pages land as suggestions for a person to confirm.',
      ),
      action(
        'attach_file',
        'Attach a picture or file',
        'To a page it may edit, for the page to show.',
      ),
      action(
        'render_pdf',
        'Make a PDF',
        'Of a page, a saved view or a binder it may read, for a signed-in person to download.',
      ),
      action(
        'resolve_context',
        "Load an item's context",
        "The stage's instructions, the item's pages, and the learnings, policies and decisions that apply.",
      ),
    ],
  },
  {
    title: 'Records',
    actions: [
      action(
        'query_entities',
        'Run an approved records query',
        "Only named queries; rows it couldn't read directly never come back.",
      ),
    ],
  },
  {
    title: 'Work queue',
    actions: [
      action('poll_queue', 'See the work queue', 'Items it may take.'),
      action('claim_item', 'Claim an item', 'On a time-limited lease.'),
      action(
        'submit_to_gate',
        "Submit work for the stage's check",
        "The item then waits at the stage's exit rule.",
      ),
      action('record_run_step', 'Record what it did', 'Model, tokens and cost for each step.'),
      action('record_premise', 'Confirm the premise holds', 'At Premise verified, with a reason.'),
      action('attach_plan', 'Write the plan', 'At Plan approved, before the work starts.'),
    ],
  },
  {
    title: 'Meetings and conversations',
    actions: [
      action('list_meetings', 'List meetings', 'Meetings it may read, by area or entity.'),
      action(
        'read_meeting',
        'Read a meeting',
        'Its times, attendees, entity, recording, transcript, decisions, tasks and proposed links.',
      ),
      action('read_transcript', 'Read a transcript', 'Numbered lines with speaker and time.'),
      action(
        'suggest_meeting_link',
        'Propose what a meeting serves',
        'The link always waits for a person to accept or reject it.',
      ),
      action(
        'suggest_meeting_task',
        'Suggest a task from a meeting',
        'It lands suggested until its owner or the organizer confirms it.',
      ),
      action(
        'file_intake',
        'File an intake item or idea',
        'It lands suggested for a person to confirm or retire.',
      ),
      action('read_conversation', "Read a page's conversation", 'Turns from web, chat and agents.'),
      action(
        'add_to_conversation',
        "Add to a page's conversation",
        'On a page it may read; chat hears only that there is a reply.',
      ),
    ],
  },
  { title: 'System', actions: [action('get_health', 'Read system health')] },
];

const notBuiltWords: Readonly<Record<string, string>> = {
  create_task: 'Create a task',
  list_gifts: 'List gifts',
  create_draft_journal_entry: 'Draft a journal entry',
};

const grouped = new Set(actionGroups.flatMap((group) => group.actions.map((entry) => entry.name)));

export function notBuiltActions(): readonly ActionWords[] {
  return verbRegistry
    .filter((verb) => !verb.servedInV1 && verb.group !== 'assistant')
    .map((verb) => action(verb.name, notBuiltWords[verb.name] ?? verb.name));
}

export function otherServedActions(): readonly ActionWords[] {
  return verbRegistry
    .filter((verb) => verb.servedInV1 && !grouped.has(verb.name))
    .map((verb) => action(verb.name, verb.name, verb.summary));
}

export const lockedActions: readonly string[] = [...FORBIDDEN_VERBS, ...FORBIDDEN_ACTIONS];

export const runShapeWords: Readonly<Record<RunShape, string>> = {
  'workflow-run': 'The platform',
  'external-run': "People's own Claude Code",
};

const engineWords: Readonly<Record<Engine, string>> = {
  'openrouter-messages': 'Quick API call · OpenRouter',
  'claude-messages': 'Quick API call · Claude (Anthropic)',
  'claude-code-sandbox': 'Claude Code in a sandbox',
  'codex-sandbox': 'Codex in a sandbox',
  'claude-managed-agent': 'Managed agent · not available yet',
  external: "People's own Claude Code or Codex",
};

const capabilityWords: Readonly<Record<CapabilityWord, string>> = {
  none: 'No standing work',
  build: 'Build',
  review: 'Review',
  fix: 'Fix',
  iterate: 'Iterate',
  merge: 'Merge',
  assist: 'Assist',
};

export const doesWords: Readonly<Record<CapabilityWord, string>> = {
  none: 'Works only when someone starts a run',
  build: 'Writes the code and opens the pull request',
  review: 'Reviews the pull request and posts findings',
  fix: 'Fixes the findings on a pull request',
  iterate: 'Reads the measurements and drafts a revision',
  merge: 'Merges low-risk changes',
  assist: 'Answers its person, and acts only within the closed low-risk set',
};

export const checkWords: Readonly<Record<ActivationCheckKey, string>> = {
  actions_exist: 'Every action exists',
  nothing_forbidden: 'No forbidden action (approve, merge, deploy, publish, advance)',
  owner_permitted: 'The person putting it live may grant each of its actions',
  engine_available: 'Its engine is available',
  no_answer_format: 'It leaves answer formats to the platform',
  practice_run: 'A practice run passed',
};

function lookup<Key extends string>(record: Readonly<Record<Key, string>>) {
  const found: ReadonlyMap<string, string> = new Map(Object.entries(record));
  return (key: Key): string => found.get(key) ?? key;
}

export const runShapeWord = lookup(runShapeWords);
export const engineWord = lookup(engineWords);
export const capabilityWord = lookup(capabilityWords);
