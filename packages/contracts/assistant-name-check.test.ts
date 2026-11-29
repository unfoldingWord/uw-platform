import { describe, expect, it } from 'vitest';
import lock from './contract-lock.json' with { type: 'json' };
import { errorReasonSchema } from './outcomes.ts';
import { CONTRACT_VERSION } from './version.ts';

describe('PA-14 a name Google cannot check is refused, not let through', () => {
  it('is a closed-set refusal of its own', () => {
    expect(errorReasonSchema.safeParse('assistant_name_check_unavailable').success).toBe(true);
  });

  it('was published at 15.21.0 with the refusal locked', () => {
    expect(lock.versions.map((version) => version.version)).toContain(CONTRACT_VERSION);
    const entry = lock.versions.find((version) => version.version === '15.21.0');
    const sets: Record<string, readonly string[]> = entry?.sets ?? {};
    expect(sets['error-reason']).toContain('assistant_name_check_unavailable');
  });
});
