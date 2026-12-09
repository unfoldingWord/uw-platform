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

const NO_HOLDS: ReadonlySet<JdArea> = new Set();

export function mayHoldArea(
  actor: Principal,
  area: JdArea,
  at: Date,
  holds: ReadonlySet<JdArea> = NO_HOLDS,
): boolean {
  if (isSensitiveArea(area) && !holds.has(area)) return false;
  return can(actor, 'read', { kind: 'area', area }, at);
}

export function holdableAreas(
  actor: Principal,
  at: Date,
  holds: ReadonlySet<JdArea> = NO_HOLDS,
): JdArea[] {
  return EVERY_AREA.filter((area) => mayHoldArea(actor, area, at, holds));
}
