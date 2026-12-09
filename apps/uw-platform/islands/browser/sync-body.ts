import {
  declineReplicaHoldCommandSchema,
  grantReplicaHoldCommandSchema,
  revokeReplicaHoldCommandSchema,
} from '@uw/contracts';
import type { ZodType } from 'zod';

type Given = ReadonlyMap<string, string>;
type Shape = (given: Given) => Readonly<Record<string, unknown>>;

const calendarDay = /^\d{4}-\d{2}-\d{2}$/;

function lastMomentOf(day: string | undefined): string | null {
  return day !== undefined && calendarDay.test(day) ? `${day}T23:59:59.000Z` : null;
}

const holdOnly: Shape = (fields) => ({ holdId: fields.get('holdId') });

export const holdSchemas: ReadonlyMap<string, ZodType> = new Map<string, ZodType>([
  ['grant_replica_hold', grantReplicaHoldCommandSchema],
  ['decline_replica_hold', declineReplicaHoldCommandSchema],
  ['revoke_replica_hold', revokeReplicaHoldCommandSchema],
]);

export const holdShapes: ReadonlyMap<string, Shape> = new Map<string, Shape>([
  [
    'grant_replica_hold',
    (fields) => ({ ...holdOnly(fields), expiresAt: lastMomentOf(fields.get('expiresOn')) }),
  ],
  ['decline_replica_hold', holdOnly],
  ['revoke_replica_hold', holdOnly],
]);
