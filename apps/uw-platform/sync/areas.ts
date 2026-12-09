import type { JdArea } from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';

export const EVERY_AREA: readonly JdArea[] = Array.from(
  { length: 10 },
  (_, decade) => `${decade}0-${decade}9`,
);

const SENSITIVE_AREAS: ReadonlySet<JdArea> = new Set(['60-69', '70-79']);

export function isSensitiveArea(area: JdArea): boolean {
  return SENSITIVE_AREAS.has(area);
}

export function mayHoldArea(actor: Principal, area: JdArea, at: Date): boolean {
  return !isSensitiveArea(area) && can(actor, 'read', { kind: 'area', area }, at);
}

export function holdableAreas(actor: Principal, at: Date): JdArea[] {
  return EVERY_AREA.filter((area) => mayHoldArea(actor, area, at));
}
