import { z } from 'zod';

export const verbNames = [
  'search_pages',
  'read_page',
  'write_page',
  'attach_file',
  'render_pdf',
  'resolve_context',
  'query_entities',
  'create_task',
  'read_collection',
  'read_view',
  'create_row',
  'set_property',
  'list_gifts',
  'create_draft_journal_entry',
  'poll_queue',
  'claim_item',
  'submit_to_gate',
  'record_run_step',
  'record_premise',
  'attach_plan',
  'get_health',
  'set_reminder',
  'cancel_reminder',
  'list_reminders',
  'read_my_calendar',
  'find_free_time',
  'hold_time',
  'release_hold',
  'propose_email',
  'propose_invite',
  'propose_page_append',
  'search_web',
  'read_web_page',
  'find_flights',
  'save_measure',
  'save_dashboard',
  'run_measure',
  'read_measure_run',
  'read_metric',
  'read_observations',
  'preview_dashboard',
  'render_chart',
  'add_story_expression',
  'update_story_expression',
  'read_story',
  'list_stories',
  'list_meetings',
  'read_meeting',
  'read_transcript',
  'suggest_meeting_link',
  'suggest_meeting_task',
  'file_intake',
  'read_conversation',
  'add_to_conversation',
] as const;

export const FORBIDDEN_VERBS = ['approve', 'merge', 'deploy', 'publish', 'advance'] as const;

export const FORBIDDEN_ACTIONS = [
  'post_journal_entry',
  'send_donor_email',
  'file_with_authority',
  'change_collection_definition',
] as const;

export const verbNameSchema = z.enum(verbNames);
export const forbiddenVerbSchema = z.enum(FORBIDDEN_VERBS);
export const forbiddenActionSchema = z.enum(FORBIDDEN_ACTIONS);

export type VerbName = z.infer<typeof verbNameSchema>;
export type ForbiddenVerb = z.infer<typeof forbiddenVerbSchema>;
export type ForbiddenAction = z.infer<typeof forbiddenActionSchema>;

type WordGroups = readonly (readonly string[])[];

const forbiddenActionWords: Readonly<Record<ForbiddenAction, WordGroups>> = {
  post_journal_entry: [
    ['post', 'posts', 'posting', 'book', 'commit', 'finalize', 'finalise'],
    ['journal', 'journals', 'ledger'],
  ],
  send_donor_email: [
    ['send', 'email', 'emails', 'mail', 'message', 'notify', 'contact'],
    ['donor', 'donors'],
  ],
  file_with_authority: [
    ['file', 'filing', 'submit', 'lodge', 'report'],
    ['authority', 'authorities', 'regulator', 'regulators', 'government', 'irs'],
  ],
  change_collection_definition: [
    [
      'change',
      'update',
      'edit',
      'set',
      'modify',
      'alter',
      'rename',
      'add',
      'remove',
      'delete',
      'drop',
      'replace',
      'define',
      'redefine',
    ],
    ['collection', 'collections'],
    [
      'definition',
      'definitions',
      'define',
      'redefine',
      'schema',
      'column',
      'columns',
      'field',
      'fields',
      'shape',
    ],
  ],
};

const actionWords = new Map<string, WordGroups>(Object.entries(forbiddenActionWords));

function wordsOf(name: string): readonly string[] {
  return name
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== '');
}

function compact(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function namesAction(name: string, action: ForbiddenAction): boolean {
  if (compact(name).includes(compact(action))) return true;
  const words = new Set(wordsOf(name));
  const groups = actionWords.get(action);
  return groups !== undefined && groups.every((group) => group.some((word) => words.has(word)));
}

function forbiddenVerbOf(name: string): ForbiddenVerb | null {
  const normal = name.trim().toLowerCase();
  return FORBIDDEN_VERBS.find((verb) => normal.includes(verb)) ?? null;
}

export function forbiddenActionOf(name: string): ForbiddenAction | null {
  return FORBIDDEN_ACTIONS.find((action) => namesAction(name, action)) ?? null;
}

export function isForbiddenVerbName(name: string): boolean {
  return forbiddenVerbOf(name) !== null || forbiddenActionOf(name) !== null;
}
