import { personaFrontmatterSchema, type Identity } from '@uw/contracts';
import { describe, expect, it } from 'vitest';
import { correlatorPersona, personaPageDraft, templatePersonas } from './personas.ts';

const harness = { id: '00000000-0000-4000-8000-000000009302', jdArea: '80-89' } as const;
const owner = 'human:00000000-0000-4000-8000-000000000001' as Identity;

describe('#254 the correlator persona', () => {
  it('holds no verb and does no standing work', () => {
    expect(correlatorPersona.toolset).toEqual([]);
    expect(correlatorPersona.capability).toBe('none');
    expect(correlatorPersona.run_shape).toBe('workflow-run');
    expect(correlatorPersona.bodyMd).toContain('name: correlator');
  });

  it('is seeded with no template, so an admin puts its page live', () => {
    const seeded = Object.values(templatePersonas).flat();
    expect(seeded.map((persona) => persona.slug)).not.toContain('correlator');
  });

  it('drafts a persona page the schema accepts, as agent:correlator', () => {
    const draft = personaPageDraft(correlatorPersona, harness, owner);
    const frontmatter = personaFrontmatterSchema.parse(draft.frontmatter);
    expect(frontmatter.identity).toBe('agent:correlator');
    expect(frontmatter.toolset).toEqual([]);
  });
});
