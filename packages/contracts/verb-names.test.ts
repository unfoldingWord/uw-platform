import { describe, expect, it } from 'vitest';
import {
  FORBIDDEN_ACTIONS,
  forbiddenActionOf,
  isForbiddenVerbName,
  verbNames,
} from './verb-names.ts';

describe('isForbiddenVerbName names a verb forbidden when any forbidden verb is inside its trimmed, lowercased name', () => {
  it.each([
    'approve',
    'Approve',
    'APPROVE',
    'approve_item',
    'gate_approve',
    'merge_pr',
    'deploy',
    'publish_page',
    'advance',
    'advance_item',
    ' approve',
  ])('forbids %j', (name) => {
    expect(isForbiddenVerbName(name)).toBe(true);
  });

  it.each(['nope', 'summarise_measurements', 'list_gifts', ''])('allows %j', (name) => {
    expect(isForbiddenVerbName(name)).toBe(false);
  });

  it('forbids no registered verb name', () => {
    expect(verbNames.filter(isForbiddenVerbName)).toEqual([]);
  });
});

const forbiddenActionNames = [
  ['post_journal_entry', 'post_journal_entry'],
  ['post_journal', 'post_journal_entry'],
  ['postJournalEntry', 'post_journal_entry'],
  ['book_ledger_entry', 'post_journal_entry'],
  ['postjournalentry', 'post_journal_entry'],
  ['send_donor_email', 'send_donor_email'],
  ['send_donor_mail', 'send_donor_email'],
  ['email_donors', 'send_donor_email'],
  ['Send-Donor-Email', 'send_donor_email'],
  ['file_with_authority', 'file_with_authority'],
  ['file_with_authorities', 'file_with_authority'],
  ['submit_to_regulator', 'file_with_authority'],
  ['change_collection_definition', 'change_collection_definition'],
  ['update_collection_definition', 'change_collection_definition'],
  ['edit_collection_schema', 'change_collection_definition'],
  ['define_collection', 'change_collection_definition'],
] as const;

describe('AB-1 the forbidden actions of PRD 4.2 are refused whatever the name is built from', () => {
  it('lists the four actions PRD 4.2 names beside the five forbidden verbs', () => {
    expect([...FORBIDDEN_ACTIONS]).toEqual([
      'post_journal_entry',
      'send_donor_email',
      'file_with_authority',
      'change_collection_definition',
    ]);
  });

  it.each(forbiddenActionNames)('forbids %j as %s', (name, action) => {
    expect(forbiddenActionOf(name)).toBe(action);
    expect(isForbiddenVerbName(name)).toBe(true);
  });

  it.each([
    'create_draft_journal_entry',
    'read_journal',
    'list_donors',
    'propose_email',
    'attach_file',
    'submit_to_gate',
    'read_collection',
    'set_property',
  ])('allows %j', (name) => {
    expect(forbiddenActionOf(name)).toBeNull();
    expect(isForbiddenVerbName(name)).toBe(false);
  });

  it('keeps every registered verb allowed', () => {
    expect(verbNames.filter((name) => forbiddenActionOf(name) !== null)).toEqual([]);
    expect(verbNames.filter(isForbiddenVerbName)).toEqual([]);
  });
});
