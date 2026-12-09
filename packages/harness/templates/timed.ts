import { TASK_STAGE } from '../runs/stage-step.ts';
import type { Template, TemplateStage } from './types.ts';

const task: TemplateStage = {
  key: TASK_STAGE,
  title: 'Timed task',
  position: 10,
  bracket: 'iterate',
  agentPickup: 'allowed',
  exitGate: 'none',
  connector: 'none',
  validators: [],
  feeds: [],
  wipLimit: 3,
};

export const timed: Template = {
  key: 'timed',
  title: 'Timed tasks',
  stages: [task],
};
