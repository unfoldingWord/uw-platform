import { describe, expect, it } from 'vitest';
import { capabilityWordSchema } from '@uw/contracts';
import { SCOUT_STAGE, stageStepOf } from './stage-step.ts';

const stages = ['scope', 'plan', 'build', 'check', 'validate', 'close'];

function atEveryStage(capability: (typeof capabilityWordSchema.options)[number]) {
  return stages.map((stage) => ({ capability, stage }));
}

describe('PE-9 the step a hosted run takes at its stage', () => {
  it('a Builder scouts at Premise verified, plans at Plan approved and works at every other stage', () => {
    expect(stageStepOf('build', 'scope')).toBe('scout');
    expect(stageStepOf('build', 'plan')).toBe('plan');
    expect(stageStepOf('build', 'build')).toBe('work');
    expect(stageStepOf('build', 'check')).toBe('work');
    expect(stageStepOf('build', 'a-custom-stage')).toBe('work');
  });

  it('a Reviewer reviews and a fix run fixes, at any stage', () => {
    for (const stage of ['scope', 'plan', 'build', 'check']) {
      expect(stageStepOf('review', stage)).toBe('review');
      expect(stageStepOf('fix', stage)).toBe('fix');
    }
  });

  it('only a Builder at Premise verified scouts', () => {
    const pairs = capabilityWordSchema.options.flatMap(atEveryStage);
    const scouting = pairs
      .filter(({ capability, stage }) => stageStepOf(capability, stage) === 'scout')
      .map(({ capability, stage }) => `${capability}@${stage}`);
    expect(scouting).toEqual([`build@${SCOUT_STAGE}`]);
  });
});
