import type { Page } from '@uw/contracts';
import { ButtonLink } from '@uw/ui/components/button.tsx';
import { Section } from '@uw/ui/components/section.tsx';
import { pageSkillFilePath } from './paths.ts';

export function SkillFile(props: { readonly page: Page }) {
  if (props.page.type !== 'skill') return null;
  return (
    <Section
      title="Skill file"
      sub="The same file runs in Claude Code and other agent-skills runners"
      attrs={{ 'data-skill-file': '' }}
    >
      <p class="m-0">
        <ButtonLink href={pageSkillFilePath(props.page.id)} icon="file-export">
          Download SKILL.md
        </ButtonLink>
      </p>
    </Section>
  );
}
