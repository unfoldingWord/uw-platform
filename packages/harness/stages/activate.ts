import {
  botAuthorsSchema,
  harnessTitleSchema,
  defaultBotAuthors,
  harnessSchema,
  repositorySchema,
  templateStageCountFits,
  type Harness,
  type JdArea,
  type RequiredCheck,
  type Stage,
} from '@uw/contracts';
import type { Caller } from '../caller.ts';
import { namesPlatformReviewer } from '../github/reviewers.ts';
import { draft, recordContext, recordHarnessEvents } from '../items/record.ts';
import { lockKeys } from '../lock-keys.ts';
import { accepted, refused, type KernelOutcome, type Refused } from '../outcome.ts';
import { storeRefusalOf } from '../port-errors.ts';
import type { Ports } from '../ports.ts';
import type { Template } from '../templates/types.ts';
import {
  adminRefusal,
  agentRefusal,
  bypassRefusal,
  stageFromTemplate,
  stageProblems,
} from './rules.ts';

type StagePorts = Pick<Ports, 'clock' | 'grants' | 'ids' | 'store'>;

export type ActivateInput = {
  readonly harnessId: string;
  readonly harnessKey: string;
  readonly title?: string;
  readonly jdArea: JdArea;
  readonly template: Template;
  readonly repository: string | null;
  readonly shadow?: boolean;
  readonly externalReviewerIdentities?: readonly string[];
  readonly botAuthors?: readonly string[];
  readonly requiredChecks: readonly RequiredCheck[];
  readonly protectedPaths?: readonly string[];
  readonly personId?: string | null;
};

export type Activated = { readonly harness: Harness; readonly stages: readonly Stage[] };

function templateRefusal(template: Template, stages: readonly Stage[]): Refused | null {
  if (!templateStageCountFits(template.key, stages.length)) {
    return refused('malformed_command', { why: 'template_stages' });
  }
  return stageProblems(stages) ?? bypassRefusal(stages);
}

function externalRefusal(external: readonly string[]): Refused | null {
  const parsed = harnessSchema.shape.externalReviewerIdentities.safeParse(external);
  if (parsed.success && !external.some(namesPlatformReviewer)) return null;
  return refused('malformed_command', { why: 'external_reviewer_identities' });
}

function botsOf(input: ActivateInput): string[] {
  return [...(input.botAuthors ?? defaultBotAuthors)];
}

function personalRefusal(input: ActivateInput): Refused | null {
  const personal = input.template.personal === true;
  const named = (input.personId ?? null) !== null;
  return named === personal ? null : refused('malformed_command', { why: 'personal_template' });
}

function inputRefusal(input: ActivateInput, external: readonly string[]): Refused | null {
  const { repository } = input;
  const personal = personalRefusal(input);
  if (personal !== null) return personal;
  if (repository !== null && !repositorySchema.safeParse(repository).success) {
    return refused('malformed_command', { repository });
  }
  if (input.title !== undefined && !harnessTitleSchema.safeParse(input.title).success) {
    return refused('malformed_command', { field: 'title' });
  }
  if (!botAuthorsSchema.safeParse(botsOf(input)).success) {
    return refused('malformed_command', { field: 'botAuthors' });
  }
  return externalRefusal(external);
}

export function harnessOf(input: ActivateInput, external: string[]): Harness {
  return {
    id: input.harnessId,
    key: input.harnessKey,
    title: (input.title ?? input.harnessKey).trim(),
    template: input.template.key,
    jdArea: input.jdArea,
    repository: input.repository,
    hostedBuilderEnabled: false,
    paused: false,
    shadow: input.shadow ?? false,
    externalReviewerIdentities: external,
    botAuthors: botsOf(input),
    frozen: false,
    freezeAllow: [],
    requiredChecks: [...input.requiredChecks],
    protectedPaths: [...(input.protectedPaths ?? [])],
    fixClaim: false,
    personId: input.personId ?? null,
    budgetMonthlyMinor: null,
  };
}

async function insertAll(
  ports: StagePorts,
  caller: Caller,
  at: Date,
  activated: Activated,
  template: Template,
): Promise<KernelOutcome<Activated>> {
  return ports.store.transaction(async (tx) => {
    const { harness, stages } = activated;
    await tx.lock(lockKeys.harnessStages(harness.id));
    const denied = await adminRefusal(ports, tx, caller, harness, at);
    if (denied !== null) return denied;
    const taken =
      (await tx.harnesses.read.byId(harness.id)) ?? (await tx.harnesses.read.byKey(harness.key));
    if (taken !== null) return refused('harness_exists', { harnessKey: harness.key });
    const { repository } = harness;
    if (repository !== null && (await tx.harnesses.read.byRepository(repository)) !== null) {
      return refused('harness_exists', { repository });
    }
    await tx.harnesses.write.insert(harness, at);
    for (const stage of stages) await tx.harnessStages.write.insert(stage);
    await recordHarnessEvents(tx, recordContext(ports, caller, at), harness.id, [
      draft('template_activated', {
        template: template.key,
        stages: [...stages].sort((a, b) => a.position - b.position).map((stage) => stage.key),
        repository: harness.repository,
        shadow: harness.shadow,
      }),
    ]);
    return accepted(activated);
  });
}

const keyConstraints: ReadonlySet<string> = new Set([
  'harnesses_key_unique',
  'harnesses_one_assistant_per_person',
]);

export async function activateTemplate(
  ports: StagePorts,
  caller: Caller,
  input: ActivateInput,
): Promise<KernelOutcome<Activated>> {
  const at = ports.clock.now();
  const agent = agentRefusal(caller);
  if (agent !== null) return agent;
  const { repository } = input;
  const external = [...(input.externalReviewerIdentities ?? [])];
  const malformed = inputRefusal(input, external);
  if (malformed !== null) return malformed;
  const harness = harnessOf(input, external);
  const stages = input.template.stages.map((stage) =>
    stageFromTemplate(stage, harness.id, ports.ids.next()),
  );
  const refusal = templateRefusal(input.template, stages);
  if (refusal !== null) return refusal;
  try {
    return await insertAll(ports, caller, at, { harness, stages }, input.template);
  } catch (error) {
    const store = storeRefusalOf(error);
    if (store === null) throw error;
    if (keyConstraints.has(store.constraint ?? '')) {
      return refused('harness_exists', { harnessKey: input.harnessKey });
    }
    if (store.constraint === 'harnesses_repository_once') {
      return refused('harness_exists', { repository });
    }
    return refused('stage_edit_refused', { code: store.code, constraint: store.constraint });
  }
}
