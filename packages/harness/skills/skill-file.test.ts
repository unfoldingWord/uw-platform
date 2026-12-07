import { describe, expect, it } from 'vitest';
import { readSkillFile, skillFileText, splitSkillFile } from './skill-file.ts';

const file =
  '---\nname: write-notes\ndescription: Draft the meeting notes.\n---\n\n# Notes\n\nDo it.\n';

describe('PE-18 the SKILL.md file of a skill page', () => {
  it('PE-18 writes the frontmatter and the body, and reads them back unchanged', () => {
    const text = skillFileText(
      { name: 'write-notes', description: 'Draft the meeting notes.' },
      '# Notes\n\nDo it.\n',
    );
    expect(text).toBe(file);
    expect(readSkillFile(text)).toEqual({
      ok: true,
      frontmatter: { name: 'write-notes', description: 'Draft the meeting notes.' },
      bodyMd: '# Notes\n\nDo it.\n',
    });
  });

  it('PE-18 reads a file written with Windows line endings', () => {
    expect(readSkillFile(file.replaceAll('\n', '\r\n'))).toMatchObject({
      ok: true,
      frontmatter: { name: 'write-notes' },
    });
  });

  it('PE-18 refuses a file with no frontmatter, an unclosed one, or one that is not a mapping', () => {
    for (const text of [
      '# Notes',
      '---\nname: a\n',
      '---\n- a\n- b\n---\nBody',
      '---\n: [\n---\n',
    ]) {
      expect(readSkillFile(text)).toEqual({ ok: false, reason: 'skill_file_unreadable' });
    }
    expect(splitSkillFile('# Notes')).toBeNull();
  });

  it('PE-18 refuses a frontmatter key the skill page does not keep, naming it', () => {
    const extra = file.replace('---\n\n', 'license: MIT\nallowed-tools: Read\n---\n\n');
    expect(readSkillFile(extra)).toEqual({
      ok: false,
      reason: 'skill_field_unsupported',
      fields: ['license', 'allowed-tools'],
    });
  });

  it('PE-18 refuses a name or description the skill page would refuse', () => {
    const named = file.replace('name: write-notes', 'name: Write Notes');
    expect(readSkillFile(named)).toEqual({ ok: false, reason: 'invalid_frontmatter' });
    const bare = file.replace('description: Draft the meeting notes.\n', '');
    expect(readSkillFile(bare)).toEqual({ ok: false, reason: 'invalid_frontmatter' });
  });
});
