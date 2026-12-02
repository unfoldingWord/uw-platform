import { describe, expect, it } from 'vitest';
import {
  principalSchema,
  verbRegistry,
  type JdArea,
  type Principal,
  type Role,
  type VerbDefinition,
} from '@uw/contracts';
import { toolCheck } from './tool-check.ts';

const at = new Date('2026-10-01T09:00:00.000Z');
const personId = '00000000-0000-4000-8000-000000000102';

function personWith(role: Role, area: JdArea): Principal {
  return principalSchema.parse({
    identity: `human:${personId}`,
    kind: 'person',
    personId,
    email: 'person2@unfoldingword.org',
    grants: [
      {
        grantId: '00000000-0000-4000-8000-000000020200',
        role,
        scopeKind: 'jd_area',
        scopeArea: area,
        expiresAt: null,
      },
    ],
    interactive: true,
  });
}

function check(verbs: readonly string[], role: Role, registry?: readonly VerbDefinition[]) {
  const activator = personWith(role, '30-39');
  return toolCheck({ personaSlug: 'iterate', verbs, activator, area: '30-39', at }, registry);
}

function servedListGifts(): readonly VerbDefinition[] {
  return verbRegistry.map((entry) =>
    entry.name === 'list_gifts' ? { ...entry, servedInV1: true } : entry,
  );
}

describe('AB-8 the tool check names the first verb a persona cannot have', () => {
  it('passes an all-served toolset an editor reaches', () => {
    expect(
      check(['search_pages', 'read_page', 'write_page', 'claim_item', 'get_health'], 'editor'),
    ).toBeNull();
  });

  it('names a verb that does not exist', () => {
    expect(check(['search_pages', 'summarise_measurements'], 'editor')).toEqual({
      verb: 'summarise_measurements',
      reason: 'unknown_verb',
      message: 'persona iterate requires verb summarise_measurements, which does not exist',
    });
  });

  it('names a registered verb that is not served as one that does not exist', () => {
    expect(check(['list_gifts'], 'editor')).toEqual({
      verb: 'list_gifts',
      reason: 'unknown_verb',
      message: 'persona iterate requires verb list_gifts, which does not exist',
    });
  });

  it('reports a forbidden verb before a verb that does not exist', () => {
    expect(check(['nope', 'approve'], 'editor')).toEqual({
      verb: 'approve',
      reason: 'forbidden_verb',
      message: 'persona iterate names approve, which no agent may hold',
    });
  });

  it('names a forbidden verb whatever its case or affix', () => {
    expect(check(['Gate_Approve'], 'editor')?.reason).toBe('forbidden_verb');
  });
});

const forbiddenActions = [
  'post_journal_entry',
  'post_journal',
  'send_donor_email',
  'send_donor_mail',
  'file_with_authority',
  'change_collection_definition',
  'update_collection_definition',
];

describe('AB-8 the tool check refuses the forbidden actions of PRD 4.2 instead of naming them missing', () => {
  it.each(forbiddenActions)('refuses %s as forbidden, before any missing verb', (name) => {
    expect(check(['summarise_measurements', name], 'admin')).toEqual({
      verb: name,
      reason: 'forbidden_verb',
      message: `persona iterate names ${name}, which no agent may hold`,
    });
  });

  it('passes every served verb an admin reaches, create_draft_journal_entry among them', () => {
    const everyVerb = verbRegistry.map((entry) => ({ ...entry, servedInV1: true }));
    const names = everyVerb.map((entry) => entry.name);
    expect(names).toContain('create_draft_journal_entry');
    const admin = principalSchema.parse({
      ...personWith('admin', '30-39'),
      grants: ['00-09', '20-29', '30-39', '40-49', '60-69', '80-89'].map((area, n) => ({
        grantId: `00000000-0000-4000-8000-00000002030${String(n)}`,
        role: 'admin',
        scopeKind: 'jd_area',
        scopeArea: area,
        expiresAt: null,
      })),
    });
    const input = { personaSlug: 'iterate', verbs: names, activator: admin, area: '30-39', at };
    expect(toolCheck(input, everyVerb)).toBeNull();
  });
});

describe("AB-8 the tool check judges a verb's reach by the activating person's grants", () => {
  it('names a resource-area verb the activating person does not reach', () => {
    expect(check(['claim_item'], 'viewer')).toEqual({
      verb: 'claim_item',
      reason: 'not_permitted',
      message:
        "persona iterate requires verb claim_item, which the activating person's grants do not reach",
    });
  });

  it('names a fixed-area verb the activating person does not reach', () => {
    expect(check(['search_pages', 'list_gifts'], 'admin', servedListGifts())).toEqual({
      verb: 'list_gifts',
      reason: 'not_permitted',
      message:
        "persona iterate requires verb list_gifts, which the activating person's grants do not reach",
    });
  });

  it('passes a fixed-area verb the activating person reaches', () => {
    const activator = personWith('editor', '40-49');
    const input = { personaSlug: 'iterate', verbs: ['list_gifts'], activator, area: '30-39', at };
    expect(toolCheck(input, servedListGifts())).toBeNull();
  });
});

describe('AB-8 the tool check names a long verb by its first 64 characters, so the failure fits its event and item', () => {
  it('cuts a long unknown verb to 64 characters in the verb and the message', () => {
    const failure = check(['a'.repeat(300)], 'editor');
    expect(failure).toEqual({
      verb: 'a'.repeat(64),
      reason: 'unknown_verb',
      message: `persona iterate requires verb ${'a'.repeat(64)}, which does not exist`,
    });
    expect(failure?.message.length).toBeLessThanOrEqual(200);
  });

  it('judges a long name on all of it, so a forbidden verb past the cut is still forbidden', () => {
    const name = `${'a'.repeat(100)}approve`;
    expect(check([name], 'editor')).toEqual({
      verb: 'a'.repeat(64),
      reason: 'forbidden_verb',
      message: `persona iterate names ${'a'.repeat(64)}, which no agent may hold`,
    });
  });

  it('keeps a long forbidden name within the event message cap', () => {
    const failure = check([`approve${'a'.repeat(600)}`], 'editor');
    expect(failure?.reason).toBe('forbidden_verb');
    expect(failure?.verb).toHaveLength(64);
    expect(failure?.message.length).toBeLessThanOrEqual(500);
  });
});
