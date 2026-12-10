import {
  approvePersonCommandSchema,
  bindCredentialCommandSchema,
  confirmRevealCommandSchema,
  createCredentialCommandSchema,
  declareJdMapCommandSchema,
  deactivatePersonCommandSchema,
  declinePersonCommandSchema,
  grantRevealCommandSchema,
  grantRoleCommandSchema,
  harnessCommandSchemas,
  nameCategoryCommandSchema,
  placeInCascadeCommandSchema,
  removeJdMapCommandSchema,
  revokeCredentialCommandSchema,
  revokeRevealCommandSchema,
  revokeRoleCommandSchema,
  rotateCredentialCommandSchema,
  saveProfileBodyCommandSchema,
  unbindCredentialCommandSchema,
} from '@uw/contracts';
import type { ZodType } from 'zod';
import { assistantSchemas, assistantShapes, minorOf } from './assistant-body.ts';
import { collectionSchemas, collectionShapes } from './collection-body.ts';
import { commsSchemas, commsShapes } from './comms-body.ts';
import { measureSchemas, measureShapes } from './measure-body.ts';
import { storySchemas, storyShapes } from './story-body.ts';
import { holdSchemas, holdShapes } from './sync-body.ts';
import { teamSchemas, teamShapes } from './team-body.ts';

export type CommandFields = Readonly<Record<string, string>>;

const schemas = new Map<string, ZodType>([
  ...Object.entries(harnessCommandSchemas),
  ...collectionSchemas,
  ...assistantSchemas,
  ...commsSchemas,
  ...measureSchemas,
  ...storySchemas,
  ...teamSchemas,
  ...holdSchemas,
  ['grant_role', grantRoleCommandSchema],
  ['revoke_role', revokeRoleCommandSchema],
  ['approve_person', approvePersonCommandSchema],
  ['decline_person', declinePersonCommandSchema],
  ['deactivate_person', deactivatePersonCommandSchema],
  ['save_profile_body', saveProfileBodyCommandSchema],
  ['name_category', nameCategoryCommandSchema],
  ['declare_jd_map', declareJdMapCommandSchema],
  ['remove_jd_map', removeJdMapCommandSchema],
  ['place_in_cascade', placeInCascadeCommandSchema],
  ['create_credential', createCredentialCommandSchema],
  ['rotate_credential', rotateCredentialCommandSchema],
  ['revoke_credential', revokeCredentialCommandSchema],
  ['bind_credential', bindCredentialCommandSchema],
  ['unbind_credential', unbindCredentialCommandSchema],
  ['grant_reveal', grantRevealCommandSchema],
  ['confirm_reveal', confirmRevealCommandSchema],
  ['revoke_reveal', revokeRevealCommandSchema],
]);
const fields = (all: CommandFields) => new Map(Object.entries(all));
const optional = (value: string | undefined): string | null =>
  value === undefined || value === '' ? null : value;

function findingsOf(text: string | undefined): readonly string[] {
  return (text ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

function entriesOf(text: string | undefined): readonly Readonly<Record<string, string>>[] {
  return (text ?? '')
    .split(',')
    .filter((pair) => pair !== '')
    .map((pair) => {
      const [itemId = '', head = ''] = pair.split(':');
      return { itemId, head, decision: 'approve' };
    });
}

type Shape = (given: ReadonlyMap<string, string>) => Readonly<Record<string, unknown>>;

const itemOnly: Shape = (given) => ({ itemId: given.get('itemId') });

function versionOf(raw: string | undefined): number | null {
  return raw === undefined || raw === '' ? null : Number(raw);
}

const none: Shape = () => ({});

const calendarDay = /^\d{4}-\d{2}-\d{2}$/;

function endOfDay(day: string | undefined): string | null | undefined {
  if (day === undefined || day === '') return null;
  return calendarDay.test(day) ? `${day}T23:59:59.000Z` : undefined;
}

const grant: Shape = (given) => {
  const [persona, capability, tier] = (given.get('grant') ?? '').split('|');
  return {
    persona,
    capability,
    expiresAt: endOfDay(given.get('expiresOn')),
    supersedes: null,
    maxTier: optional(tier),
  };
};

const ORG_SCOPE = 'org';

const roleGrant: Shape = (given) => {
  const scope = given.get('scope') ?? '';
  return {
    personId: given.get('personId'),
    role: given.get('role'),
    scopeKind: scope === ORG_SCOPE ? 'org' : 'jd_area',
    scopeArea: scope === ORG_SCOPE ? null : scope,
    expiresAt: endOfDay(given.get('expiresOn')),
  };
};

const personOnly: Shape = (given) => ({ personId: given.get('personId') });

const credentialOnly: Shape = (given) => ({ credentialId: given.get('credentialId') });

const sealing: Shape = (given) => ({
  rotateBy: optional(given.get('rotateBy')),
  expiresAt: endOfDay(given.get('expiresOn')),
  value: given.get('value'),
});

const newCredential: Shape = (given) => ({
  jdArea: given.get('jdArea'),
  jdRef: optional(given.get('jdRef')?.trim()),
  name: given.get('name')?.trim(),
  kind: given.get('kind'),
  ownerId: given.get('ownerId'),
  ...sealing(given),
});

const credentialBinding: Shape = (given) => ({
  ...credentialOnly(given),
  harnessId: given.get('harnessId'),
  connectorKey: given.get('connectorKey'),
});

const revealGrant: Shape = (given) => ({
  ...credentialOnly(given),
  personId: given.get('personId'),
  minutes: Number(given.get('minutes')),
});

function cadenceOf(given: ReadonlyMap<string, string>): Record<string, unknown> {
  const every = given.get('every');
  const at = given.get('at');
  if (every === 'week') return { every, weekday: Number(given.get('weekday')), at };
  if (every === 'month') return { every, day: Number(given.get('day')), at };
  return { every, at };
}

const timer: Shape = (given) => ({
  persona: given.get('persona'),
  cadence: cadenceOf(given),
  title: given.get('title'),
  inputPageId: optional(given.get('inputPageId')),
});

const grantOnly: Shape = (given) => ({ grantId: given.get('grantId') });

const switched =
  (field: string): Shape =>
  (given) => ({ [field]: given.get(field) === 'true' });

const stageKeyOnly: Shape = (given) => ({ stageKey: optional(given.get('stageKey')) });

const stageField = /^stage\.(\d+)\.(.+)$/;

function rowsOf(given: ReadonlyMap<string, string>): readonly ReadonlyMap<string, string>[] {
  const rows = new Map<number, Map<string, string>>();
  for (const [name, value] of given) {
    const match = stageField.exec(name);
    if (match === null) continue;
    const index = Number(match[1]);
    const row = rows.get(index) ?? new Map<string, string>();
    row.set(match[2] ?? '', value);
    rows.set(index, row);
  }
  return [...rows.entries()].sort(([a], [b]) => a - b).map(([, row]) => row);
}

function stageRuleOf(row: ReadonlyMap<string, string>): Readonly<Record<string, unknown>> {
  return {
    id: row.get('id'),
    agentPickup: row.get('agentPickup'),
    exitGate: row.get('exitGate'),
    wipLimit: Number(row.get('wipLimit')),
    instructionsPageId: optional(row.get('instructionsPageId')),
    validators: [...row.entries()]
      .filter(([name]) => name.startsWith('validator.'))
      .map(([, value]) => value),
  };
}

const shapes: ReadonlyMap<string, Shape> = new Map<string, Shape>([
  ...collectionShapes,
  ...assistantShapes,
  ...commsShapes,
  ...measureShapes,
  ...storyShapes,
  ...teamShapes,
  ...holdShapes,
  ['open_workflow_draft', none],
  ['set_stage_rules', (given) => ({ stages: rowsOf(given).map(stageRuleOf) })],
  ['set_shadow', switched('shadow')],
  ['set_hosted_builder', switched('enabled')],
  ['set_dispatch_allowed', switched('allowed')],
  ['set_workflow_budget', (given) => ({ monthlyMinor: minorOf(given.get('monthlyDollars')) })],
  ['set_freeze', (given) => ({ ...switched('frozen')(given), allow: [] })],
  ['pause', stageKeyOnly],
  ['resume', stageKeyOnly],
  ['discard_workflow_draft', none],
  ['publish_workflow_draft', (given) => ({ revision: versionOf(given.get('revision')) })],
  ['take_over_workflow_draft', (given) => ({ reason: given.get('reason') })],
  ['enqueue', (given) => ({ title: given.get('title'), pageId: null, due: null })],
  [
    'reorder',
    (given) => ({ itemId: given.get('itemId'), beforeItemId: optional(given.get('beforeItemId')) }),
  ],
  ['schedule_regular_tweak', grant],
  ['set_timer', timer],
  ['clear_timer', (given) => ({ persona: given.get('persona') })],
  ['revoke_delegation', (given) => ({ delegationId: given.get('delegationId') })],
  ['grant_role', roleGrant],
  ['revoke_role', (given) => ({ grantId: given.get('grantId') })],
  ['approve_person', personOnly],
  ['decline_person', personOnly],
  ['deactivate_person', personOnly],
  [
    'save_profile_body',
    (given) => ({
      personId: given.get('personId'),
      expectedVersion: versionOf(given.get('expectedVersion')),
      bodyMd: given.get('bodyMd') ?? '',
    }),
  ],
  ['name_category', (given) => ({ category: given.get('category'), name: given.get('name') })],
  [
    'declare_jd_map',
    (given) => ({
      jdArea: given.get('jdArea'),
      cascadePageId: given.get('cascadePageId'),
      relation: given.get('relation'),
      note: optional(given.get('note')),
    }),
  ],
  ['remove_jd_map', (given) => ({ mapId: given.get('mapId') })],
  [
    'place_in_cascade',
    (given) => ({
      entityKind: given.get('entityKind'),
      entityId: given.get('entityId'),
      cascadePageId: optional(given.get('cascadePageId')),
    }),
  ],
  ['create_credential', newCredential],
  ['rotate_credential', (given) => ({ ...credentialOnly(given), ...sealing(given) })],
  ['revoke_credential', credentialOnly],
  ['bind_credential', credentialBinding],
  ['unbind_credential', credentialBinding],
  ['grant_reveal', revealGrant],
  ['confirm_reveal', grantOnly],
  ['revoke_reveal', grantOnly],
  ['claim', itemOnly],
  ['release', itemOnly],
  [
    'submit_to_gate',
    (given) => ({ itemId: given.get('itemId'), to: null, pullRequest: null, head: null }),
  ],
  ['take_over', itemOnly],
  ['stop_run', itemOnly],
  [
    'add_stage_instructions',
    (given) => ({ stageId: given.get('stageId'), title: given.get('title') }),
  ],
  ['decide_gates', (given) => ({ entries: entriesOf(given.get('entries')) })],
  [
    'refute_finding',
    (given) => ({
      itemId: given.get('itemId'),
      runId: given.get('runId'),
      finding: Number(given.get('finding')),
    }),
  ],
  ['approve', (given) => ({ itemId: given.get('itemId'), head: optional(given.get('head')) })],
  [
    'reject',
    (given) => ({ itemId: given.get('itemId'), findings: findingsOf(given.get('findings')) }),
  ],
  [
    'activate_persona',
    (given) => ({
      pageId: given.get('pageId'),
      expectedVersion: versionOf(given.get('expectedVersion')),
    }),
  ],
  [
    'override',
    (given) => ({
      itemId: given.get('itemId'),
      head: optional(given.get('head')),
      reason: given.get('reason'),
    }),
  ],
]);

export function commandBody(
  command: string,
  given: CommandFields,
  requestId: string,
): Readonly<Record<string, unknown>> | null {
  const shape = shapes.get(command);
  const schema = schemas.get(command);
  if (shape === undefined || schema === undefined) return null;
  const body = { command, requestId, ...shape(fields(given)) };
  return schema.safeParse(body).success ? body : null;
}
