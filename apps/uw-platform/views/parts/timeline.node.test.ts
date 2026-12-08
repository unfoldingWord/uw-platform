import { describe, expect, it } from 'vitest';
import { dotOf } from './timeline.tsx';

describe('the timeline dot', () => {
  it('marks only what a person decides or is asked to decide with the human dot', () => {
    for (const name of ['gate_waiting', 'gate_approved', 'gate_rejected', 'gate_overridden']) {
      expect(dotOf(name), name).toBe('human');
    }
    for (const name of ['checks_passed', 'submitted_to_gate', 'gate_refused_to_agent']) {
      expect(dotOf(name), name).not.toBe('human');
    }
  });

  it('draws an event of no kind as a ring a dark screen still shows', () => {
    expect(dotOf('item_created')).toContain('border-text-3');
  });
});
