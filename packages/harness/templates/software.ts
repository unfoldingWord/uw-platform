import type { Template } from './types.ts';
import { eightStages } from './eight-stages.ts';

export const software: Template = eightStages(
  'software',
  'Software delivery',
  [
    'Backlog issue',
    'Premise verified',
    'Plan approved',
    'Commits to PR',
    'CI and review verdict',
    'Merge',
    'Deploy watched',
    'Issue closed and learning',
  ],
  'merge',
  {
    checks: {
      scope: ['premise_holds'],
      plan: ['plan_attached'],
      build: ['pull_request_declared'],
      check: ['checks_green', 'reviewer_approved_head'],
    },
    loops: { check: ['build'] },
  },
);
