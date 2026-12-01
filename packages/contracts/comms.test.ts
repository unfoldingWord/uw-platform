import { describe, expect, it } from 'vitest';
import {
  ASSISTED_LINK_APPLY_BP,
  ASSISTED_LINK_FLOOR_BP,
  chatCommandWordSchema,
  intakeFrontmatterSchema,
  MAX_RECORDING_BYTES,
  pageTopicSchema,
} from './comms.ts';
import { commsCommandSchemas } from './comms-commands.ts';
import { assistReplySchema, transcriptFrontmatterSchema } from './meetings.ts';

describe('#254 the comms closed sets and limits', () => {
  it('CM-3 the bot knows exactly six words, approve not among them', () => {
    expect(chatCommandWordSchema.options).toEqual([
      'task',
      'intake',
      'idea',
      'decision',
      'action',
      'help',
    ]);
    expect(chatCommandWordSchema.safeParse('approve').success).toBe(false);
  });

  it('CM-15 applies a link at 85 percent and drops one under 50, and caps a recording at 4 GiB', () => {
    expect([ASSISTED_LINK_APPLY_BP, ASSISTED_LINK_FLOOR_BP]).toEqual([8500, 5000]);
    expect(MAX_RECORDING_BYTES).toBe(4 * 1024 ** 3);
  });
});

describe('#254 the comms frontmatter', () => {
  it('CM-1 a page topic is one trimmed line with no slash, so it never takes a harness topic', () => {
    expect(pageTopicSchema.safeParse('Annual report').success).toBe(true);
    expect(pageTopicSchema.safeParse('software/item-0000abcd').success).toBe(false);
    expect(pageTopicSchema.safeParse(' padded').success).toBe(false);
  });

  it('CM-23 an intake item defaults to a request with no entity', () => {
    expect(intakeFrontmatterSchema.parse({ filedVia: 'chat' })).toEqual({
      kind: 'request',
      filedVia: 'chat',
      entity: null,
      topic: null,
    });
    expect(intakeFrontmatterSchema.safeParse({ filedVia: 'email' }).success).toBe(false);
  });

  it('CM-10 a transcript names each speaker label once', () => {
    const transcript = {
      meeting: '00000000-0000-4000-8000-000000254001',
      source: 'zoom',
      sourceId: 'uuid-1==',
      recordedAt: '2026-11-20T15:00:00Z',
      durationSeconds: 1800,
      speakers: [
        { label: 'Ana', personId: null },
        { label: 'Ana', personId: null },
      ],
    };
    expect(transcriptFrontmatterSchema.safeParse(transcript).success).toBe(false);
  });

  it('CM-15 an assist reply carries confidence in basis points within 0 to 10000', () => {
    const link = { entityPageId: '00000000-0000-4000-8000-000000254002', why: 'Named.' };
    expect(assistReplySchema.safeParse({ links: [{ ...link, confidenceBp: 9000 }] }).success).toBe(
      true,
    );
    expect(assistReplySchema.safeParse({ links: [{ ...link, confidenceBp: 10001 }] }).success).toBe(
      false,
    );
  });
});

describe('#254 the comms person commands', () => {
  it('#254 every person command carries its own name and a request id, and refuses extra keys', () => {
    for (const [name, schema] of Object.entries(commsCommandSchemas)) {
      expect(schema.safeParse({ command: name }).success).toBe(false);
    }
    const confirm = {
      command: 'confirm_task',
      requestId: '00000000-0000-4000-8000-000000254003',
      taskId: '00000000-0000-4000-8000-000000254004',
    };
    expect(commsCommandSchemas.confirm_task.safeParse(confirm).success).toBe(true);
    expect(commsCommandSchemas.confirm_task.safeParse({ ...confirm, as: 'agent' }).success).toBe(
      false,
    );
  });

  it('#254 a meeting ends after it starts', () => {
    const meeting = {
      command: 'create_meeting',
      requestId: '00000000-0000-4000-8000-000000254003',
      pageId: '00000000-0000-4000-8000-000000254001',
      jdArea: '30-39',
      title: 'Weekly sync',
      slug: 'meeting-2026-11-20-weekly-sync',
      entityPageId: null,
      startsAt: '2026-11-20T15:00:00Z',
      endsAt: '2026-11-20T15:30:00Z',
      timeZone: 'America/Chicago',
      attendeePersonIds: [],
      guestEmails: [],
      calendarSourceId: null,
    };
    expect(commsCommandSchemas.create_meeting.safeParse(meeting).success).toBe(true);
    expect(
      commsCommandSchemas.create_meeting.safeParse({ ...meeting, endsAt: meeting.startsAt })
        .success,
    ).toBe(false);
  });
});
