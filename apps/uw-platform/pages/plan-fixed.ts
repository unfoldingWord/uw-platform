const PLAN = 'plan';

export const planFixed = {
  ok: false,
  reason: 'not_permitted',
  detail: { why: 'plan_from_its_run' },
} as const;

export function isPlan(type: string): boolean {
  return type === PLAN;
}
