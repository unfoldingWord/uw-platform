import type { CapabilityWord, Engine, RunShape } from '@uw/contracts';
import { engineDescriptor } from '../engines.ts';
import {
  declarationInstructions,
  planInstructions,
  scoutInstructions,
  verdictInstructions,
  type ReportedBy,
} from '../github/formats.ts';
import { runShapes } from './shapes.ts';
import { PLAN_STAGE, SCOUT_STAGE, stageStepOf, type StageWork } from './stage-step.ts';

const stepLines: ReadonlyMap<StageWork, (by: ReportedBy) => readonly string[]> = new Map<
  StageWork,
  (by: ReportedBy) => readonly string[]
>([
  [
    'scout',
    () => [
      'Decide whether the premise of this item still holds. This run only judges the premise: change nothing.',
      ...scoutInstructions(),
    ],
  ],
  [
    'plan',
    () => [
      'Plan the work this item asks for. This run only writes the plan: change nothing.',
      ...planInstructions(),
    ],
  ],
  [
    'task',
    () => [
      'This item was added by a timer. Do the task your instructions describe for this firing, with only the tools you hold.',
      'Read the page linked to the item for its inputs when there is one, and write your output where your instructions say.',
      'Open no pull request and change no repository.',
    ],
  ],
  [
    'work',
    () => [
      "Do the work this item asks for with the tools you hold, following the item's plan when there is one.",
      '',
      'When you open the pull request:',
      ...declarationInstructions(),
    ],
  ],
  [
    'fix',
    () => [
      'A review of this item found the defects quoted above. Fix them on the branch you are given and change nothing else.',
      "Keep the change within a quarter of the pull request's changed lines, in the files it already touches. Beside them you may add or change only test files (named .test. or .spec., or under a test, tests or __tests__ directory at the repository root or a package root under packages/ or apps/) and markdown under docs/ or a README or CHANGELOG.",
      'Never touch AGENTS.md, CLAUDE.md, SKILL.md, or anything under .claude/, .github/, skills/ or a persona directory unless the pull request already does.',
      'Do not change what the pull request declares. Commit your fix and do not push: the platform runs the repository declared checks and pushes when they pass.',
    ],
  ],
  ['review', (by) => verdictInstructions(by)],
]);

export function stepInstructions(step: StageWork, by: ReportedBy = 'tool'): readonly string[] {
  return stepLines.get(step)?.(by) ?? [];
}

export function reportedBy(engine: Engine): ReportedBy {
  return engineDescriptor(engine).kind === 'sandbox' ? 'answer' : 'tool';
}

const otherStage = 'other';
const shapeHosts = new Map(Object.entries(runShapes));

const defaultStages: readonly string[] = [SCOUT_STAGE, PLAN_STAGE, otherStage];
const stepOrder: readonly StageWork[] = ['scout', 'plan', 'task', 'work', 'review', 'fix'];

export function personaSteps(
  capability: CapabilityWord,
  runShape: RunShape,
  stageKeys: readonly string[] = defaultStages,
): readonly StageWork[] {
  if (shapeHosts.get(runShape)?.host !== 'platform') return [];
  if (capability === 'none' || capability === 'assist') return [];
  const keys = stageKeys.length === 0 ? defaultStages : stageKeys;
  const steps = new Set(keys.map((stage) => stageStepOf(capability, stage)));
  return stepOrder.filter((step) => steps.has(step));
}
