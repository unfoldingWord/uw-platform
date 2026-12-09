import { describe, expect, it } from 'vitest';
import { idOf } from '@uw/sync-client/testing/rows';
import { parseFile, renderFile, sameTop } from './markdown.ts';

const view = {
  id: idOf(1),
  version: 3,
  title: 'Field notes: "week 1"',
  frontmatter: { jd_category: '12', tags: ['a', 'b'] },
  bodyMd: '# Notes\n\nFirst line.\n',
};

const written = [
  '---',
  `uw_id: "${idOf(1)}"`,
  'uw_version: 3',
  'title: "Field notes: \\"week 1\\""',
  'jd_category: "12"',
  'tags: ["a","b"]',
  '---',
  '# Notes',
  '',
  'First line.',
  '',
].join('\n');

describe('a page as a markdown file', () => {
  it('keeps the id, version and title in the frontmatter and the text verbatim below it', () => {
    expect(renderFile(view)).toBe(written);
  });

  it('leaves out the version of a draft the platform has not seen yet', () => {
    expect(renderFile({ ...view, version: null })).not.toContain('uw_version');
  });

  it('reads back what it wrote', () => {
    const parsed = parseFile(written);
    expect(parsed?.uwId).toBe(idOf(1));
    expect(parsed?.uwVersion).toBe(3);
    expect(parsed?.title).toBe('Field notes: "week 1"');
    expect(parsed?.bodyMd).toBe(view.bodyMd);
    expect(parsed === null ? false : sameTop(parsed, view)).toBe(true);
  });

  it('reads plain values a person typed without quotes, and Windows line ends', () => {
    const parsed = parseFile('---\r\ntitle: Plain title\r\njd_category: 12\r\n---\r\nText\r\n');
    expect(parsed?.title).toBe('Plain title');
    expect(parsed?.fields.get('jd_category')).toBe(12);
    expect(parsed?.bodyMd).toBe('Text\n');
    expect(parsed?.uwId).toBeNull();
  });

  it('takes a file with no frontmatter as all text and no title', () => {
    expect(parseFile('Just text')).toMatchObject({ title: null, bodyMd: 'Just text' });
  });

  it('cannot read a frontmatter block that never closes', () => {
    expect(parseFile('---\ntitle: "x"\nno end')).toBeNull();
  });

  it('notices a changed frontmatter value, a changed id or a line it cannot read', () => {
    const changed = (text: string) => {
      const parsed = parseFile(text);
      return parsed === null ? false : !sameTop(parsed, view);
    };
    expect(changed(written.replace('"12"', '"13"'))).toBe(true);
    expect(changed(written.replace('uw_version: 3', 'uw_version: 9'))).toBe(true);
    expect(changed(written.replace('tags: ["a","b"]', 'tags:\n  - a'))).toBe(true);
    expect(changed(written.replace('title: "Field notes: \\"week 1\\""', 'title: "New"'))).toBe(
      false,
    );
  });
});
