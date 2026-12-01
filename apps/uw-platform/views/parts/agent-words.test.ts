import { describe, expect, it } from 'vitest';
import { lockedActions, notBuiltActions } from './agent-words.ts';

describe('PA-17 the agent card does not call the assistant verbs unbuilt', () => {
  it('leaves the reminder verbs, served only in an assistant turn, out of the not-built list', () => {
    const names = notBuiltActions().map((words) => words.name);
    expect(names).not.toContain('set_reminder');
    expect(names).not.toContain('cancel_reminder');
    expect(names).not.toContain('list_reminders');
    expect(names).not.toContain('read_my_calendar');
    expect(names).not.toContain('hold_time');
    expect(names).toContain('list_gifts');
  });
});

describe('AB-1 the agent card locks every forbidden verb and forbidden action', () => {
  it('lists the five forbidden verbs, then the four forbidden actions of PRD 4.2', () => {
    expect(lockedActions).toEqual([
      'approve',
      'merge',
      'deploy',
      'publish',
      'advance',
      'post_journal_entry',
      'send_donor_email',
      'file_with_authority',
      'change_collection_definition',
    ]);
  });
});
