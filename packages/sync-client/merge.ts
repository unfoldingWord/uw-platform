import { applyPatch, structuredPatch } from 'diff';

const CONTEXT_LINES = 2;

export function proposeMerge(base: string, mine: string, theirs: string): string | null {
  const patch = structuredPatch('base', 'mine', base, mine, undefined, undefined, {
    context: CONTEXT_LINES,
  });
  const merged = applyPatch(theirs, patch);
  return merged === false ? null : merged;
}
