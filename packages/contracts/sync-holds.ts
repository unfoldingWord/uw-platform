import { z } from 'zod';

export const HOLD_MAX_DAYS = 90;

export const holdAreaSchema = z.enum(['60-69', '70-79']);

export const replicaHoldSchema = z.strictObject({
  area: holdAreaSchema,
  until: z.iso.datetime(),
});

const holdReason = z
  .string()
  .max(280)
  .refine((value) => value.trim().length > 0, 'a reason is not blank');

export const requestReplicaHoldCommandSchema = z.strictObject({
  command: z.literal('request_replica_hold'),
  requestId: z.uuid(),
  replicaId: z.uuid(),
  area: holdAreaSchema,
  reason: holdReason,
});

export const grantReplicaHoldCommandSchema = z.strictObject({
  command: z.literal('grant_replica_hold'),
  requestId: z.uuid(),
  holdId: z.uuid(),
  expiresAt: z.iso.datetime(),
});

export const declineReplicaHoldCommandSchema = z.strictObject({
  command: z.literal('decline_replica_hold'),
  requestId: z.uuid(),
  holdId: z.uuid(),
});

export const revokeReplicaHoldCommandSchema = z.strictObject({
  command: z.literal('revoke_replica_hold'),
  requestId: z.uuid(),
  holdId: z.uuid(),
});

export type HoldArea = z.infer<typeof holdAreaSchema>;
export type ReplicaHold = z.infer<typeof replicaHoldSchema>;
export type RequestReplicaHoldCommand = z.infer<typeof requestReplicaHoldCommandSchema>;
export type GrantReplicaHoldCommand = z.infer<typeof grantReplicaHoldCommandSchema>;
export type DeclineReplicaHoldCommand = z.infer<typeof declineReplicaHoldCommandSchema>;
export type RevokeReplicaHoldCommand = z.infer<typeof revokeReplicaHoldCommandSchema>;
