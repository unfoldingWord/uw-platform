import { describe, expect, it } from 'vitest';
import { contextParts } from './bodies.ts';
import { promptSourceOf } from './prompt-source.ts';
import { workPrompt } from './prompts.ts';

const itemId = '00000000-0000-4000-8000-000000000276';
const bodyMd = [
  '## What will change',
  '',
  'Retry the sync job when the remote answers 503.',
  '',
  '## Files',
  '',
  '- `apps/sync/job.ts`',
  '',
].join('\n');

const plan = {
  id: '00000000-0000-4000-8000-0000000002f1',
  type: 'plan',
  jdArea: '80-89',
  slug: `plan-${itemId}`,
  title: 'Plan for Retry the sync job',
  status: 'active',
  bodyMd,
};

function decision(n: number) {
  return {
    page: {
      id: `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`,
      type: 'decision',
      jdArea: '80-89',
      slug: `decision-${n.toString()}`,
      title: `Decision ${n.toString()}: ${'a binding rule about how this area works '.repeat(3)}`,
      status: 'active',
    },
    level: 'area',
    decidedOn: '2026-11-01',
    learnings: [],
  };
}

const reply = {
  decisions: Array.from({ length: 600 }, (_, n) => decision(n)),
  plan,
  premise: { reason: 'the sync still drops jobs', at: '2026-12-03T10:00:00.000Z' },
  policies: [],
  learnings: [],
};

describe('PE-11 the plan reaches the Builder whole', () => {
  it('keeps the plan and the scout reason out of the context that is cut to its limit', () => {
    expect(JSON.stringify(reply.decisions).length).toBeGreaterThan(60_000);
    const parts = contextParts(reply);
    expect(parts.context).toHaveLength(60_000);
    expect(parts.context).not.toContain('"plan"');
    expect(parts.plan).toBe(`${plan.title}\n\n${bodyMd}`);
    expect(parts.premise).toBe('the sync still drops jobs');
    const prompt = workPrompt(
      promptSourceOf(
        { title: 'Retry the sync job', titleSource: null, prompts: [], comments: [], ...parts },
        itemId,
      ),
    );
    expect(prompt).toContain('Retry the sync job when the remote answers 503.');
    expect(prompt).toContain('apps/sync/job.ts');
    expect(prompt).toContain('the sync still drops jobs');
    expect(prompt.indexOf("The item's plan")).toBeGreaterThan(prompt.indexOf('Context:'));
  });

  it('answers no plan and no reason when the context carries none', () => {
    const parts = contextParts({ decisions: [], plan: null, premise: null });
    expect(parts).toEqual({ context: '{"decisions":[]}', plan: null, premise: null });
  });
});
