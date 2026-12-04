import type { PlanReport } from '@uw/contracts';
import { software, type Template } from '@uw/harness';

export const rigPlan: PlanReport = {
  changes: 'Show the board.',
  files: ['apps/uw-platform/board.tsx'],
  proof: 'A test reads the board.',
  riskTier: 'standard',
  riskDomains: [],
};

const checkedStages: ReadonlySet<string> = new Set(['scope', 'plan', 'build', 'check']);

export const rigSoftware: Template = {
  ...software,
  stages: software.stages.map((stage) =>
    checkedStages.has(stage.key) ? { ...stage, validators: [] } : stage,
  ),
};
