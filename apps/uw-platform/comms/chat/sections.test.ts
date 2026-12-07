import { describe, expect, it } from 'vitest';
import { applied, insertionUnder, type CaptureHeading } from './sections.ts';

function captured(body: string, heading: CaptureHeading, line: string): string {
  return applied(body, insertionUnder(body, heading, line));
}

describe('CM-5 a captured line goes under its section heading', () => {
  it('appends at the end of the named section, before the next heading', () => {
    const body = '# Plan\n\n## Decisions\n\n- Ship in May\n\n## Notes\n\nSee below.\n';
    expect(captured(body, 'Decisions', 'Meet on Fridays')).toBe(
      '# Plan\n\n## Decisions\n\n- Ship in May\n- Meet on Fridays\n\n## Notes\n\nSee below.\n',
    );
  });

  it('adds the section at the end when the page has none, and fills an empty body', () => {
    expect(captured('Intro text.\n', 'Action items', 'Call Ana')).toBe(
      'Intro text.\n\n## Action items\n\n- Call Ana\n',
    );
    expect(captured('', 'Decisions', 'Meet on Fridays')).toBe('## Decisions\n\n- Meet on Fridays');
  });

  it('fills an empty section right under its heading', () => {
    expect(captured('## Decisions\n## Notes\n', 'Decisions', 'Meet')).toBe(
      '## Decisions\n\n- Meet\n## Notes\n',
    );
  });
});
