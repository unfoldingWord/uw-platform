import type { Principal } from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Choice } from './collection-edit.tsx';
import { areaLabel, everyArea } from './names.ts';

export function writableAreas(actor: Principal, at: Date): readonly string[] {
  return everyArea().filter((area) => can(actor, 'write', { kind: 'area', area }, at));
}

export function areaChoices(actor: Principal, at: Date): readonly Choice[] {
  return writableAreas(actor, at).map((area) => ({ value: area, label: areaLabel(area) }));
}
