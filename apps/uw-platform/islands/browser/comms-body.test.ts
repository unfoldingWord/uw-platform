import { describe, expect, it } from 'vitest';
import { commsCommandSchemas } from '@uw/contracts';
import { commandBody } from './command-body.ts';

const requestId = 'f0000000-0000-4000-8000-000000000254';
const pageId = 'a0000000-0000-4000-8000-000000000254';
const otherId = 'b0000000-0000-4000-8000-000000000254';

describe('#254 the comms forms send the person commands', () => {
  it('builds create_meeting from a date, two wall-clock times and a zone', () => {
    const fields = {
      pageId,
      title: 'Titus notes review',
      jdArea: '10-19',
      entityPageId: '',
      date: '2026-12-01',
      starts: '14:00',
      ends: '15:00',
      timeZone: 'America/New_York',
      guestEmails: 'partner@example.org, ,second@example.org',
      calendarSourceId: otherId,
    };
    expect(commandBody('create_meeting', fields, requestId)).toEqual({
      command: 'create_meeting',
      requestId,
      pageId,
      jdArea: '10-19',
      title: 'Titus notes review',
      slug: 'meeting-2026-12-01-titus-notes-review',
      entityPageId: null,
      startsAt: '2026-12-01T19:00:00.000Z',
      endsAt: '2026-12-01T20:00:00.000Z',
      timeZone: 'America/New_York',
      attendeePersonIds: [],
      guestEmails: ['partner@example.org', 'second@example.org'],
      calendarSourceId: otherId,
    });
  });

  it('sends nothing for a meeting that ends before it starts or names no real zone', () => {
    const base = {
      pageId,
      title: 'Review',
      jdArea: '10-19',
      date: '2026-12-01',
      starts: '14:00',
      ends: '13:00',
      timeZone: 'UTC',
    };
    expect(commandBody('create_meeting', base, requestId)).toBeNull();
    const zone = { ...base, ends: '15:00', timeZone: 'Mars/Olympus' };
    expect(commandBody('create_meeting', zone, requestId)).toBeNull();
  });
});

describe('#254 the transcript and calendar forms send the person commands', () => {
  it('builds the transcript line commands, reading the line as a number and blanks as null', () => {
    const line = { transcriptPageId: pageId, line: '188' };
    expect(
      commandBody(
        'suggest_task_from_line',
        { ...line, title: 'Draft notes', ownerPersonId: '', due: '' },
        requestId,
      ),
    ).toEqual({
      command: 'suggest_task_from_line',
      requestId,
      transcriptPageId: pageId,
      line: 188,
      title: 'Draft notes',
      ownerPersonId: null,
      due: null,
    });
    expect(commandBody('capture_line_as_decision', line, requestId)).toMatchObject({ line: 188 });
    expect(
      commandBody(
        'map_speaker',
        { transcriptPageId: pageId, label: 'Speaker 4', personId: otherId },
        requestId,
      ),
    ).toMatchObject({ label: 'Speaker 4', personId: otherId });
  });

  it('builds the calendar, entity and topic commands', () => {
    const watch = {
      googleCalendarId: 'team@example.org',
      label: 'Team',
      jdArea: '10-19',
      entityPageId: '',
    };
    expect(commandBody('watch_calendar', watch, requestId)).toMatchObject({ entityPageId: null });
    expect(
      commandBody(
        'set_meeting_entity',
        { meetingPageId: pageId, entityPageId: otherId, applyToSeries: 'true' },
        requestId,
      ),
    ).toMatchObject({ applyToSeries: true });
    expect(commandBody('link_topic', { pageId, topic: 'Titus notes' }, requestId)).toMatchObject({
      topic: 'Titus notes',
    });
    expect(commandBody('link_topic', { pageId, topic: 'a/b' }, requestId)).toBeNull();
  });
});

describe('#254 every comms command has a form body', () => {
  it('has a form body for every comms command', () => {
    const samples: Readonly<Record<string, Readonly<Record<string, string>>>> = {
      retry_calendar_event: { meetingPageId: pageId },
      unlink_topic: { pageId },
      decide_link_suggestion: { suggestionId: pageId, decision: 'accept' },
      undo_meeting_link: { suggestionId: pageId },
      request_meeting_assist: { meetingPageId: pageId, want: 'both' },
      confirm_task: { taskId: pageId },
      dismiss_task: { taskId: pageId },
      unwatch_calendar: { sourceId: pageId },
      attach_recording: { recordingId: pageId, meetingPageId: otherId },
      retry_recording_copy: { recordingId: pageId },
      check_channel_now: { jdArea: '10-19' },
    };
    for (const [command, fields] of Object.entries(samples)) {
      expect(commandBody(command, fields, requestId)).toMatchObject({ command, requestId });
    }
    const covered = new Set([
      ...Object.keys(samples),
      'create_meeting',
      'suggest_task_from_line',
      'capture_line_as_decision',
      'map_speaker',
      'watch_calendar',
      'set_meeting_entity',
      'link_topic',
    ]);
    expect([...covered].sort()).toEqual(Object.keys(commsCommandSchemas).sort());
  });
});
