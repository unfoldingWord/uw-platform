import { verbIo, skillFrontmatterSchema } from '../../packages/contracts/index.ts';
import { skillFileText, splitSkillFile } from '../../packages/harness/skills/skill-file.ts';

export type SkillPage = { readonly frontmatter: unknown; readonly bodyMd: string };

export function skillFileOf(exported: unknown): string {
  const read = verbIo.read_page.output.safeParse(exported);
  const page = read.success ? read.data.page : null;
  const frontmatter = skillFrontmatterSchema.safeParse(page?.frontmatter);
  if (page === null || page.type !== 'skill' || !frontmatter.success) {
    throw new Error('the exported page is not a skill page');
  }
  return skillFileText(frontmatter.data, page.bodyMd);
}

export function skillPageOf(file: string): SkillPage {
  const split = splitSkillFile(file);
  if (split === null) throw new Error('the skill file has no closed frontmatter');
  return split;
}
